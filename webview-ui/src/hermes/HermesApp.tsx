import './hermes.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_CHARACTER_PROFILES } from '../../../core/src/defaultCharacterProfiles.js';
import { initBrowserMock } from '../browserMock.js';
import { loadWardrobe } from '../characters/loadWardrobe.js';
import { sheetToOfficeSprites } from '../characters/officeSprites.js';
import { CharacterRenderer } from '../characters/renderer.js';
import { CHARACTER_SITTING_OFFSET_PX, TOOL_OVERLAY_VERTICAL_OFFSET } from '../constants.js';
import { OfficeCanvas } from '../office/components/OfficeCanvas.js';
import { EditorState } from '../office/editor/editorState.js';
import { OfficeState } from '../office/engine/officeState.js';
import { setFloorSprites } from '../office/floorTiles.js';
import { buildDynamicCatalog } from '../office/layout/furnitureCatalog.js';
import { migrateLayoutColors } from '../office/layout/layoutSerializer.js';
import { setCarpetSprites } from '../office/sprites/carpetTiles.js';
import { setCharacterTemplates } from '../office/sprites/spriteData.js';
import { CharacterState, type OfficeLayout, TILE_SIZE } from '../office/types.js';
import { setWallSprites } from '../office/wallTiles.js';
import { buildControlRoom, expandOpenRoom, planSeats, workstationIds } from './controlRoom.js';
import { FeedAccessError, POLL_INTERVAL_MS, requestFeed } from './feed.js';
import type { HermesFeed, ReconciledAgent } from './model.js';
import { instanceId, listInstances, reconcileAgents, retainUnavailableBoards } from './model.js';
import { fitOfficeFrame, getOfficeBounds, getOpenRoomExtraColumns } from './officeFraming.js';
import {
  decisionKey,
  groupWorkload,
  teamAgentStatus,
  teamDecisions,
  type WorkGroup,
  workloadHeading,
  workloadLabel,
  type WorkState,
} from './workload.js';

const editorState = new EditorState();
const noop = () => undefined;
const stateMark: Record<WorkState, string> = {
  evan: '!',
  followup: '↗',
  blocked: '!',
  review: '◇',
  active: '▶',
  unconfirmed: '?',
  stale: '◷',
};

const teamArea = { id: 'team', label: 'Équipe' };

function projectLabels(agent: ReconciledAgent): string[] {
  return [
    ...new Set(
      agent.cards.map((card) => card.boardLabel).filter((label): label is string => !!label),
    ),
  ];
}

function Workload({
  groups,
  onJump,
}: {
  groups: readonly WorkGroup[];
  onJump?: (state: WorkState) => void;
}) {
  return (
    <span className="hermes-workload">
      {groups.map(({ state, cards }) => {
        const Pill = onJump ? 'button' : 'span';
        return (
          <Pill
            className={`hermes-workload-pill work-${state}`}
            key={state}
            onClick={onJump && (() => onJump(state))}
          >
            {state === 'blocked' && <b aria-hidden="true">!</b>}
            {workloadLabel(state, cards.length)}
          </Pill>
        );
      })}
    </span>
  );
}

function syncOffice(
  office: OfficeState,
  agents: ReconciledAgent[],
  seats: Map<number, string>,
): void {
  for (const [id, character] of office.characters) {
    if (seats.get(id) === character.seatId) continue;
    office.removeAgent(id);
    // Hermes switches scopes immediately. The engine's despawn animation would
    // keep the ID occupied and prevent addAgent from placing it at its new post.
    office.characters.delete(id);
  }
  for (const agent of agents) {
    const seat = seats.get(agent.id);
    if (!seat || !office.seats.has(seat)) continue;
    office.addAgent(agent.id, agent.id % DEFAULT_CHARACTER_PROFILES.length, 0, seat, true);
    const character = office.characters.get(agent.id);
    if (!character) continue;
    if (character.isActive !== agent.active) office.setAgentActive(agent.id, agent.active);
    // Keep an inactive Kanban avatar at its workstation, without typing or drifting into another island.
    if (!agent.active) {
      character.state = CharacterState.IDLE;
      character.wanderTimer = Infinity;
    }
  }
}

export default function HermesApp({ feedEndpoint = '/api/hermes', headerLink }: { feedEndpoint?: string; headerLink?: React.ReactNode }) {
  const [room, setRoom] = useState<{
    office: OfficeState;
    open: OfficeLayout;
    split: OfficeLayout;
  } | null>(null);
  const office = room?.office ?? null;
  const [feed, setFeed] = useState<HermesFeed | null>(null);
  const [feedStale, setFeedStale] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [lastGoodAt, setLastGoodAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [priorityDecision, setPriorityDecision] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 50em)').matches);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [officeZoom, setOfficeZoom] = useState(2);
  const officeViewport = useRef<HTMLElement>(null);
  const detailPane = useRef<HTMLElement>(null);
  const detailHeader = useRef<HTMLElement>(null);
  const panRef = useRef({ x: 0, y: 0 });
  const badges = useRef(new Map<number, HTMLButtonElement>());
  const signs = useRef<(HTMLSpanElement | null)[]>([]);

  const positionBadges = useCallback(
    ({
      offsetX,
      offsetY,
      width,
      height,
    }: {
      offsetX: number;
      offsetY: number;
      width: number;
      height: number;
    }) => {
      if (!office || !width || !height) return;
      officeViewport.current?.style.setProperty(
        '--compact-badge-width',
        `${((3.75 * TILE_SIZE * officeZoom * 100) / width).toFixed(2)}%`,
      );
      for (const [index, sign] of signs.current.entries()) {
        if (!sign) continue;
        const x = (offsetX + (index === 0 ? 5.5 : 15.5) * TILE_SIZE * officeZoom) / width;
        const y = (offsetY + 10.1 * TILE_SIZE * officeZoom) / height;
        sign.style.setProperty('--zone-x', `${(x * 100).toFixed(2)}%`);
        sign.style.setProperty('--zone-y', `${(y * 100).toFixed(2)}%`);
      }
      for (const [id, badge] of badges.current) {
        const character = office.characters.get(id);
        if (!character) {
          badge.hidden = true;
          continue;
        }
        const sitting = character.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
        const x = (offsetX + character.x * officeZoom) / width;
        const feet = (offsetY + character.y * officeZoom) / height;
        const head =
          (offsetY + (character.y + sitting - TOOL_OVERLAY_VERTICAL_OFFSET) * officeZoom) / height;
        badge.hidden = x < 0 || x > 1 || feet < 0 || head > 1;
        if (badge.hidden) continue;
        badge.style.setProperty('--badge-x', `${(x * 100).toFixed(2)}%`);
        badge.style.setProperty('--badge-y', `${(head * 100).toFixed(2)}%`);
        badge.toggleAttribute('data-sprite-hover', office.hoveredAgentId === id);
      }
    },
    [office, officeZoom],
  );

  const teamMode = feed?.team === true;
  const agents = useMemo(
    () =>
      reconcileAgents(
        (feed?.boards ?? []).map((board) =>
          feedStale ? { ...board, source_state: 'unavailable' } : board,
        ),
        teamMode,
      ),
    [feed, feedStale, teamMode],
  );
  const degraded =
    feedStale || (feed?.boards.some((board) => board.source_state !== 'ok') ?? false);
  const instances = useMemo(() => listInstances(feed?.boards ?? []), [feed]);
  const canOverview = !teamMode && !compact && instances.length === 2;
  const focus = teamMode
    ? undefined
    : (instances.find((instance) => instance.id === scope) ??
      (!canOverview ? instances[0] : undefined));
  const areas = useMemo(
    () => (teamMode ? [teamArea] : focus ? [focus] : instances),
    [teamMode, focus, instances],
  );
  const splitRoom = areas.length === 2;
  const visibleAgents = useMemo(
    () =>
      teamMode ? agents : focus ? agents.filter((agent) => agent.instanceId === focus.id) : agents,
    [agents, focus, teamMode],
  );
  const seats = useMemo(
    () =>
      planSeats(
        visibleAgents,
        areas.map(({ id }) => id),
      ),
    [visibleAgents, areas],
  );
  const overflow = visibleAgents.length - seats.size;
  const selected = visibleAgents.find((agent) => agent.id === selectedId) ?? null;
  const workload = useMemo(
    () => new Map(agents.map((agent) => [agent.id, groupWorkload(agent.cards, teamMode)])),
    [agents, teamMode],
  );
  const selectedGroups = (selected ? (workload.get(selected.id) ?? []) : []).map((group) => {
    if (!priorityDecision || group.state !== 'evan') return group;
    const first = group.cards.find((card) => decisionKey(card) === priorityDecision);
    return first
      ? { ...group, cards: [first, ...group.cards.filter((card) => card !== first)] }
      : group;
  });
  const decisions = useMemo(() => (teamMode ? teamDecisions(agents) : []), [agents, teamMode]);
  const selectedStatus =
    teamMode && selected
      ? teamAgentStatus(selected.cards, feedStale || (degraded && !selected.cards.length))
      : null;

  useEffect(() => {
    document.title = 'Hermes Kanban · Pixel Agents';
    const media = window.matchMedia('(max-width: 50em)');
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    resize();
    return () => media.removeEventListener('change', resize);
  }, []);

  useEffect(() => {
    const viewport = officeViewport.current;
    if (!room || !viewport) return;
    const base = splitRoom ? room.split : room.open;
    const baseBounds = getOfficeBounds(base);
    let layout = base;
    let bounds = baseBounds;
    const fit = () => {
      const rect = viewport.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.round(rect.width * dpr) / dpr;
      const height = Math.round(rect.height * dpr) / dpr;
      if (width <= 0 || height <= 0) return;
      const extra = splitRoom ? 0 : getOpenRoomExtraColumns(baseBounds, width, height, dpr);
      if (layout.cols !== base.cols + extra) {
        layout = expandOpenRoom(base, extra);
        bounds = getOfficeBounds(layout);
      }
      if (room.office.getLayout() !== layout) room.office.rebuildFromLayout(layout);
      const frame = fitOfficeFrame(
        layout,
        bounds,
        width,
        height,
        dpr,
        splitRoom ? 'center' : 'full-width',
      );
      panRef.current = frame.pan;
      setOfficeZoom(frame.zoom);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    window.addEventListener('resize', fit);
    fit();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [room, splitRoom]);

  useEffect(() => {
    let cancelled = false;
    void initBrowserMock()
      .then((assets) => {
        if (cancelled) return;
        setFloorSprites(assets.floorSprites);
        setWallSprites(assets.wallSets);
        setCarpetSprites(assets.carpetSets);
        buildDynamicCatalog({ catalog: assets.furnitureCatalog, sprites: assets.furnitureSprites });
        if (!assets.layout) throw new Error('Carte du bureau introuvable');
        const source = migrateLayoutColors(assets.layout as OfficeLayout);
        const open = buildControlRoom(source, 'open');
        const split = buildControlRoom(source, 'split');
        const office = new OfficeState(open);
        if (workstationIds.some((id) => office.seatWorkstations.get(id) !== `${id}-pc`)) {
          throw new Error('Postes du bureau incomplets');
        }
        setRoom({ office, open, split });
      })
      .catch((error: unknown) => {
        if (!cancelled) setAssetError(error instanceof Error ? error.message : String(error));
      });
    void loadWardrobe()
      .then((wardrobe) => {
        if (cancelled) return;
        const characterRenderer = new CharacterRenderer(wardrobe);
        setCharacterTemplates(
          DEFAULT_CHARACTER_PROFILES.map((profile) =>
            sheetToOfficeSprites(characterRenderer.sheet(profile)),
          ),
        );
      })
      .catch((error: unknown) => {
        console.error('[Hermes] Character assets unavailable', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const lifetime = new AbortController();
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const next = await requestFeed(lifetime.signal, 5_000, feedEndpoint);
        if (!lifetime.signal.aborted) {
          setFeed((previous) => ({
            ...next,
            boards: retainUnavailableBoards(next.boards, previous?.boards ?? []),
          }));
          if (next.boards.some((board) => board.source_state === 'ok')) {
            const receivedAt = Date.now();
            setLastGoodAt(receivedAt);
            setNow(receivedAt);
          }
          setFeedStale(false);
          setAccessDenied(false);
        }
      } catch (error) {
        if (lifetime.signal.aborted) return;
        if (error instanceof FeedAccessError) {
          setFeed(null);
          setLastGoodAt(null);
          setSelectedId(null);
          setAccessDenied(true);
        }
        setFeedStale(true);
      } finally {
        if (!lifetime.signal.aborted) timer = window.setTimeout(refresh, POLL_INTERVAL_MS);
      }
    };
    void refresh();
    return () => {
      lifetime.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [feedEndpoint]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!office) return;
    syncOffice(office, visibleAgents, seats);
    office.selectedAgentId = seats.has(selectedId ?? -1) ? selectedId : null;
    if (selectedId !== null && !selected) setSelectedId(null);
  }, [visibleAgents, seats, office, selectedId, selected]);

  const selectAgent = (id: number) => {
    setPriorityDecision(null);
    if (detailPane.current) detailPane.current.scrollTop = 0;
    setSelectedId(id);
    if (office?.characters.has(id)) {
      office.selectedAgentId = id;
      office.breakCameraFollow();
    }
  };

  const closeDetails = () => {
    setSelectedId(null);
    if (office) office.selectedAgentId = null;
  };

  const jumpToWork = (state: WorkState) => {
    const pane = detailPane.current;
    const target = pane?.querySelector<HTMLElement>(`[data-workgroup="${state}"]`);
    if (pane && target)
      pane.scrollTop = target.offsetTop - (detailHeader.current?.offsetHeight ?? 0);
  };

  const openDecision = (decision: (typeof decisions)[number]) => {
    selectAgent(decision.agentId);
    setPriorityDecision(decision.key);
    window.requestAnimationFrame(() => jumpToWork('evan'));
  };

  return (
    <main className={`hermes-shell ${teamMode ? 'is-team' : ''}`}>
      <header className="hermes-header">
        {headerLink}
        <div>
          <p className="hermes-kicker">
            {teamMode ? 'ÉQUIPE HERMES · LECTURE SEULE' : 'READ-ONLY HERMES KANBAN'}
          </p>
          <h1>{teamMode ? 'Salle des agents' : 'Agent office'}</h1>
        </div>
        <div className={`hermes-source ${degraded ? 'is-stale' : ''}`}>
          <div role="status">
            <span className="hermes-source-dot" aria-hidden="true" />
            {accessDenied
              ? 'Accès refusé · reconnecte-toi au Hub'
              : degraded
                ? 'Source indisponible · données possiblement périmées'
                : feed
                  ? 'Flux en direct'
                  : 'Connexion…'}
          </div>
          <small>
            {lastGoodAt === null
              ? 'Aucune mise à jour'
              : `Dernière mise à jour : ${Math.max(0, Math.floor((now - lastGoodAt) / 1_000)).toString()} s`}
          </small>
        </div>
      </header>

      <div className={`hermes-sources ${teamMode ? 'is-team' : ''}`}>
        {teamMode ? (
          <section className="hermes-decisions" aria-labelledby="hermes-decisions-title">
            <div className="hermes-decisions-heading">
              <strong id="hermes-decisions-title">Décisions pour Evan</strong>
              <span>
                {feedStale
                  ? 'Source indisponible'
                  : `${decisions.length.toString()} en attente${degraded ? ' · partiel' : ''}`}
              </span>
            </div>
            <div className="hermes-decision-list">
              {!degraded && decisions.length === 0 && <p>Rien à décider.</p>}
              {!feedStale &&
                decisions.map((decision) => (
                  <button type="button" key={decision.key} onClick={() => openDecision(decision)}>
                    <strong>
                      {decision.boardLabel}
                      {decisions.some(
                        (other) => other.key !== decision.key && other.boardId === decision.boardId,
                      )
                        ? ` · ${decision.title}`
                        : ''}
                    </strong>
                    <span>{decision.assignee}</span>
                    <small>{decision.reason}</small>
                  </button>
                ))}
            </div>
          </section>
        ) : (
          <>
            {instances.length > 1 && (
              <nav className="hermes-instance-strip" aria-label="Instances Hermes">
                {canOverview && (
                  <button
                    type="button"
                    aria-pressed={!focus}
                    onClick={() => {
                      setScope(null);
                      closeDetails();
                    }}
                  >
                    Vue d’ensemble
                  </button>
                )}
                {instances.map((instance) => (
                  <button
                    type="button"
                    key={instance.id}
                    aria-pressed={focus?.id === instance.id}
                    onClick={() => {
                      setScope(instance.id);
                      closeDetails();
                    }}
                  >
                    {instance.label}
                  </button>
                ))}
              </nav>
            )}
            <section className="hermes-board-strip" aria-label="Board source state">
              {(feed?.boards ?? [])
                .filter((board) => !focus || instanceId(board) === focus.id)
                .map((board) => (
                  <div key={board.id} className={`hermes-board ${board.source_state}`}>
                    <strong>{board.label}</strong>
                    <span>
                      {!feedStale && board.source_state === 'ok'
                        ? 'Available'
                        : 'Unavailable · stale data'}
                    </span>
                  </div>
                ))}
              {!feed && feedStale && !accessDenied && (
                <div className="hermes-board unavailable">Feed unavailable · no data loaded</div>
              )}
            </section>
          </>
        )}
      </div>

      <div className={`hermes-stage${selected ? ' is-inspecting' : ''}`}>
        <section ref={officeViewport} className="hermes-office" aria-label="Pixel Agents office">
          {office ? (
            <OfficeCanvas
              officeState={office}
              onClick={selectAgent}
              isEditMode={false}
              editorState={editorState}
              onEditorTileAction={noop}
              onEditorEraseAction={noop}
              onEditorSelectionChange={noop}
              onDeleteSelected={noop}
              onRotateSelected={noop}
              onDrop={noop}
              editorTick={0}
              zoom={officeZoom}
              onZoomChange={noop}
              panRef={panRef}
              showAreas={false}
              activeAreaLabel={null}
              onFrame={positionBadges}
            />
          ) : (
            <div className="hermes-loading">
              {assetError ? `Office unavailable: ${assetError}` : 'Loading native office assets…'}
            </div>
          )}
          {office &&
            splitRoom &&
            areas.map((area, index) => (
              <span
                className={`hermes-zone-sign zone-${index.toString()}`}
                key={area.id}
                ref={(el) => {
                  signs.current[index] = el;
                }}
              >
                {area.label}
              </span>
            ))}
          {office &&
            visibleAgents
              .filter((agent) => seats.has(agent.id))
              .map((agent) => {
                const groups = workload.get(agent.id) ?? [];
                const card = groups[0]?.cards[0];
                const status = teamMode
                  ? teamAgentStatus(agent.cards, feedStale || (degraded && !agent.cards.length))
                  : null;
                const summary = status
                  ? [status.label]
                  : groups.map(({ state, cards }) => workloadLabel(state, cards.length));
                return (
                  <button
                    className={`hermes-agent-badge work-${status?.state ?? groups[0]?.state ?? 'none'}`}
                    type="button"
                    key={agent.id}
                    data-instance={agent.instanceId}
                    data-seat={seats.get(agent.id)}
                    ref={(el) => {
                      if (el) badges.current.set(agent.id, el);
                      else badges.current.delete(agent.id);
                    }}
                    aria-pressed={selectedId === agent.id}
                    aria-label={[
                      agent.assignee,
                      ...(areas.length === 2
                        ? [
                            instances.find((instance) => instance.id === agent.instanceId)?.label ??
                              agent.instanceId,
                          ]
                        : []),
                      ...summary,
                      ...(card ? [card.title] : []),
                    ].join(' · ')}
                    onClick={() => selectAgent(agent.id)}
                  >
                    <span className="hermes-agent-label">
                      <strong>{agent.assignee}</strong>
                    </span>
                    {teamMode ? (
                      <span className="hermes-agent-status">{status?.label}</span>
                    ) : compact ? (
                      <span className="hermes-badge-marks" aria-hidden="true">
                        {groups.map(({ state }) => (
                          <span key={state} className={`work-${state}`}>
                            {stateMark[state]}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <Workload groups={groups} />
                    )}
                    {!compact && card && <span className="hermes-agent-task">{card.title}</span>}
                  </button>
                );
              })}
        </section>

        <aside
          ref={detailPane}
          className={`hermes-detail ${selected ? 'is-open' : ''}`}
          aria-live="polite"
        >
          {selected ? (
            <>
              <header className="hermes-detail-header" ref={detailHeader}>
                <button
                  className="hermes-close"
                  onClick={closeDetails}
                  aria-label="Fermer le détail"
                >
                  ×
                </button>
                <p className="hermes-kicker">TÂCHES DU BOT</p>
                <h2>{selected.assignee}</h2>
                {instances.length > 1 && (
                  <p className="hermes-detail-scope">
                    {instances.find((instance) => instance.id === selected.instanceId)?.label}
                  </p>
                )}
                <div className="hermes-detail-summary">
                  {selectedStatus ? (
                    <span className={`hermes-team-status work-${selectedStatus.state}`}>
                      {selectedStatus.label}
                    </span>
                  ) : (
                    <Workload groups={selectedGroups} onJump={jumpToWork} />
                  )}
                </div>
              </header>
              {teamMode && selectedGroups.length === 0 && (
                <div className="hermes-detail-quiet">
                  {degraded
                    ? 'Impossible de confirmer les projets pendant la panne.'
                    : 'Aucun projet actif à signaler.'}
                </div>
              )}
              {selectedGroups.map(({ state, cards }) => (
                <section
                  className={`hermes-workgroup work-${state}`}
                  data-workgroup={state}
                  key={state}
                >
                  <h3>
                    {workloadHeading(state)} <span>· {cards.length}</span>
                  </h3>
                  <div className="hermes-cards">
                    {cards.map((card) => (
                      <article
                        key={`${card.boardId ?? ''}:${card.id.toString()}`}
                        className="hermes-card"
                      >
                        <div className="hermes-card-meta">
                          <span>{card.boardLabel}</span>
                          {card.sourceStale && (
                            <span>
                              Dernier état :{' '}
                              {card.status === 'blocked'
                                ? 'bloquée'
                                : card.status === 'running'
                                  ? 'en cours'
                                  : card.status === 'review' || card.status === 'in_review'
                                    ? 'à valider'
                                    : 'inconnu'}
                            </span>
                          )}
                        </div>
                        <h4>{card.title}</h4>
                        {card.status === 'running' && (
                          <p>
                            {teamMode
                              ? state === 'active'
                                ? 'Activité confirmée'
                                : 'Activité non confirmée'
                              : state === 'active'
                                ? 'Heartbeat récent'
                                : 'Heartbeat non confirmé'}
                          </p>
                        )}
                        {card.block && (
                          <div className={`hermes-block-reason work-${state}`}>
                            <strong>{teamMode ? workloadHeading(state) : card.block.kind}</strong>
                            <p>{card.block.reason}</p>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </>
          ) : (
            <div className="hermes-detail-empty">
              <span>↖</span>
              Sélectionne un bot pour voir les tâches et le détail des blocages.
            </div>
          )}
        </aside>
        <nav className="hermes-roster" aria-label="Assignees">
          {overflow > 0 && (
            <p className="hermes-overflow">{overflow} hors scène · sélection depuis la liste</p>
          )}
          {visibleAgents.map((agent) => {
            const groups = workload.get(agent.id) ?? [];
            const status = teamMode
              ? teamAgentStatus(agent.cards, feedStale || (degraded && !agent.cards.length))
              : null;
            const projects = teamMode ? projectLabels(agent) : [];
            return (
              <button
                key={agent.id}
                className={`hermes-avatar work-${status?.state ?? groups[0]?.state ?? 'none'} ${selectedId === agent.id ? 'selected' : ''}`}
                onClick={() => selectAgent(agent.id)}
              >
                <span className="hermes-avatar-dot" />
                <span>
                  <strong>{agent.assignee}</strong>
                  {areas.length === 2 && (
                    <small className="hermes-roster-scope">
                      {instances.find((instance) => instance.id === agent.instanceId)?.label}
                    </small>
                  )}
                  {teamMode ? (
                    <>
                      <small className="hermes-roster-status">{status?.label}</small>
                      <small className="hermes-roster-projects">
                        {projects.length > 0
                          ? projects.join(' · ')
                          : degraded
                            ? 'État inconnu'
                            : 'Aucun projet actif'}
                      </small>
                    </>
                  ) : (
                    <Workload groups={groups} />
                  )}
                </span>
                <b>{teamMode ? '›' : agent.cards.length}</b>
              </button>
            );
          })}
          {feed && visibleAgents.length === 0 && !degraded && (
            <p>Aucun bot avec une carte à suivre.</p>
          )}
        </nav>
      </div>
    </main>
  );
}