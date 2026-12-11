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
import { CharacterState, type OfficeLayout } from '../office/types.js';
import { setWallSprites } from '../office/wallTiles.js';
import { POLL_INTERVAL_MS, requestFeed } from './feed.js';
import type { HermesFeed, ReconciledAgent } from './model.js';
import { reconcileAgents, retainUnavailableBoards } from './model.js';
import { fitOfficeFrame, getOfficeBounds } from './officeFraming.js';
import {
  groupWorkload,
  type WorkGroup,
  workloadHeading,
  workloadLabel,
  type WorkState,
} from './workload.js';

const editorState = new EditorState();
const noop = () => undefined;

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

function syncOffice(office: OfficeState, agents: ReconciledAgent[]): void {
  const expected = new Set(agents.map((agent) => agent.id));
  for (const id of office.characters.keys()) {
    if (!expected.has(id)) office.removeAgent(id);
  }
  for (const agent of agents) {
    office.addAgent(agent.id, agent.id % DEFAULT_CHARACTER_PROFILES.length, 0, undefined, true);
    office.setAgentActive(agent.id, agent.active);
    const character = office.characters.get(agent.id);
    if (!character) continue;
    character.bubbleType =
      agent.visualStatus === 'blocked'
        ? 'permission'
        : agent.visualStatus === 'review'
          ? 'waiting'
          : null;
    character.waitingAwaitingInput = false;
  }
}

export default function HermesApp() {
  const [office, setOffice] = useState<OfficeState | null>(null);
  const [feed, setFeed] = useState<HermesFeed | null>(null);
  const [feedStale, setFeedStale] = useState(false);
  const [lastGoodAt, setLastGoodAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [officeZoom, setOfficeZoom] = useState(2);
  const officeViewport = useRef<HTMLElement>(null);
  const detailPane = useRef<HTMLElement>(null);
  const detailHeader = useRef<HTMLElement>(null);
  const panRef = useRef({ x: 0, y: 0 });
  const badges = useRef(new Map<number, HTMLButtonElement>());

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

  const agents = useMemo(
    () =>
      reconcileAgents(
        (feed?.boards ?? []).map((board) =>
          feedStale ? { ...board, source_state: 'unavailable' } : board,
        ),
      ),
    [feed, feedStale],
  );
  const degraded =
    feedStale || (feed?.boards.some((board) => board.source_state !== 'ok') ?? false);
  const selected = agents.find((agent) => agent.id === selectedId) ?? null;
  const workload = useMemo(
    () => new Map(agents.map((agent) => [agent.id, groupWorkload(agent.cards)])),
    [agents],
  );
  const selectedGroups = selected ? (workload.get(selected.id) ?? []) : [];

  useEffect(() => {
    document.title = 'Hermes Kanban · Pixel Agents';
  }, []);

  useEffect(() => {
    const viewport = officeViewport.current;
    if (!office || !viewport) return;
    const layout = office.getLayout();
    const bounds = getOfficeBounds(layout);
    const fit = () => {
      const { width, height } = viewport.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const frame = fitOfficeFrame(layout, bounds, width, height, window.devicePixelRatio || 1);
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
  }, [office]);

  useEffect(() => {
    let cancelled = false;
    void initBrowserMock()
      .then((assets) => {
        if (cancelled) return;
        setFloorSprites(assets.floorSprites);
        setWallSprites(assets.wallSets);
        setCarpetSprites(assets.carpetSets);
        buildDynamicCatalog({ catalog: assets.furnitureCatalog, sprites: assets.furnitureSprites });
        const layout = assets.layout
          ? migrateLayoutColors(assets.layout as OfficeLayout)
          : undefined;
        setOffice(new OfficeState(layout));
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
        const next = await requestFeed(lifetime.signal);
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
        }
      } catch {
        if (!lifetime.signal.aborted) setFeedStale(true);
      } finally {
        if (!lifetime.signal.aborted) timer = window.setTimeout(refresh, POLL_INTERVAL_MS);
      }
    };
    void refresh();
    return () => {
      lifetime.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!office) return;
    syncOffice(office, agents);
    if (selectedId !== null && !agents.some((agent) => agent.id === selectedId)) {
      setSelectedId(null);
    }
  }, [agents, office, selectedId]);

  const selectAgent = (id: number) => {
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

  return (
    <main className="hermes-shell">
      <header className="hermes-header">
        <div>
          <p className="hermes-kicker">READ-ONLY HERMES KANBAN</p>
          <h1>Agent office</h1>
        </div>
        <div className={`hermes-source ${degraded ? 'is-stale' : ''}`}>
          <div role="status">
            <span className="hermes-source-dot" aria-hidden="true" />
            {degraded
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

      <section className="hermes-board-strip" aria-label="Board source state">
        {(feed?.boards ?? []).map((board) => (
          <div key={board.id} className={`hermes-board ${board.source_state}`}>
            <strong>{board.label}</strong>
            <span>
              {!feedStale && board.source_state === 'ok' ? 'Available' : 'Unavailable · stale data'}
            </span>
          </div>
        ))}
        {!feed && feedStale && (
          <div className="hermes-board unavailable">Feed unavailable · no data loaded</div>
        )}
      </section>

      <div className="hermes-stage">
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
            agents.map((agent) => {
              const groups = workload.get(agent.id) ?? [];
              const card = groups[0]?.cards[0];
              const summary = groups.map(({ state, cards }) => workloadLabel(state, cards.length));
              return (
                <button
                  className={`hermes-agent-badge work-${groups[0]?.state ?? 'none'}`}
                  type="button"
                  key={agent.id}
                  ref={(el) => {
                    if (el) badges.current.set(agent.id, el);
                    else badges.current.delete(agent.id);
                  }}
                  aria-pressed={selectedId === agent.id}
                  aria-label={[agent.assignee, ...summary, ...(card ? [card.title] : [])].join(
                    ' · ',
                  )}
                  onClick={() => selectAgent(agent.id)}
                >
                  <span className="hermes-agent-label">
                    <strong>{agent.assignee}</strong>
                  </span>
                  <Workload groups={groups} />
                  {card && <span className="hermes-agent-task">{card.title}</span>}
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
                <button className="hermes-close" onClick={closeDetails} aria-label="Close details">
                  ×
                </button>
                <p className="hermes-kicker">TÂCHES DU BOT</p>
                <h2>{selected.assignee}</h2>
                <div className="hermes-detail-summary">
                  <Workload groups={selectedGroups} onJump={jumpToWork} />
                </div>
              </header>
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
                            {state === 'active' ? 'Heartbeat récent' : 'Heartbeat non confirmé'}
                          </p>
                        )}
                        {card.block && (
                          <div className="hermes-block-reason">
                            <strong>{card.block.kind}</strong>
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
          {agents.map((agent) => (
            <button
              key={agent.assignee}
              className={`hermes-avatar work-${workload.get(agent.id)?.[0]?.state ?? 'none'} ${selectedId === agent.id ? 'selected' : ''}`}
              onClick={() => selectAgent(agent.id)}
            >
              <span className="hermes-avatar-dot" />
              <span>
                <strong>{agent.assignee}</strong>
                <Workload groups={workload.get(agent.id) ?? []} />
              </span>
              <b>{agent.cards.length}</b>
            </button>
          ))}
          {feed && agents.length === 0 && !degraded && (
            <p>No active assignees on available boards.</p>
          )}
        </nav>
      </div>
    </main>
  );
}
