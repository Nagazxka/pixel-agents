import './hermes.css';

import { useEffect, useMemo, useRef, useState } from 'react';

import { DEFAULT_CHARACTER_PROFILES } from '../../../core/src/defaultCharacterProfiles.js';
import { initBrowserMock } from '../browserMock.js';
import { loadWardrobe } from '../characters/loadWardrobe.js';
import { sheetToOfficeSprites } from '../characters/officeSprites.js';
import { CharacterRenderer } from '../characters/renderer.js';
import { OfficeCanvas } from '../office/components/OfficeCanvas.js';
import { EditorState } from '../office/editor/editorState.js';
import { OfficeState } from '../office/engine/officeState.js';
import { setFloorSprites } from '../office/floorTiles.js';
import { buildDynamicCatalog } from '../office/layout/furnitureCatalog.js';
import { migrateLayoutColors } from '../office/layout/layoutSerializer.js';
import { setCarpetSprites } from '../office/sprites/carpetTiles.js';
import { setCharacterTemplates } from '../office/sprites/spriteData.js';
import type { OfficeLayout } from '../office/types.js';
import { setWallSprites } from '../office/wallTiles.js';
import type { HermesFeed, ReconciledAgent } from './model.js';
import { reconcileAgents, retainUnavailableBoards } from './model.js';
import { fitOfficeFrame, getOfficeBounds } from './officeFraming.js';

const editorState = new EditorState();
const noop = () => undefined;

function statusLabel(status: ReconciledAgent['visualStatus']): string {
  switch (status) {
    case 'blocked':
      return 'Blocked';
    case 'review':
      return 'Review';
    case 'running':
      return 'Running · heartbeat';
    case 'running-stale':
      return 'Running · stale/unproven';
  }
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
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [officeZoom, setOfficeZoom] = useState(2);
  const officeViewport = useRef<HTMLElement>(null);
  const panRef = useRef({ x: 0, y: 0 });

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
    let cancelled = false;
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const response = await fetch('/api/hermes', { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status.toString()}`);
        const next = (await response.json()) as HermesFeed;
        if (!cancelled) {
          setFeed((previous) => ({
            ...next,
            boards: retainUnavailableBoards(next.boards, previous?.boards ?? []),
          }));
          setFeedStale(false);
        }
      } catch {
        if (!cancelled) setFeedStale(true);
      } finally {
        if (!cancelled) timer = window.setTimeout(refresh, 10_000);
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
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

  return (
    <main className="hermes-shell">
      <header className="hermes-header">
        <div>
          <p className="hermes-kicker">READ-ONLY HERMES KANBAN</p>
          <h1>Agent office</h1>
        </div>
        <div className={`hermes-source ${degraded ? 'is-stale' : ''}`} role="status">
          <span />
          {degraded
            ? 'Source unavailable · data may be stale'
            : feed
              ? 'Live feed · refresh 10s'
              : 'Connecting…'}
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
            />
          ) : (
            <div className="hermes-loading">
              {assetError ? `Office unavailable: ${assetError}` : 'Loading native office assets…'}
            </div>
          )}
        </section>

        <aside className={`hermes-detail ${selected ? 'is-open' : ''}`} aria-live="polite">
          {selected ? (
            <>
              <button
                className="hermes-close"
                onClick={() => setSelectedId(null)}
                aria-label="Close details"
              >
                ×
              </button>
              <p className="hermes-kicker">ASSIGNEE</p>
              <h2>{selected.assignee}</h2>
              <div className={`hermes-status ${selected.visualStatus}`}>
                {statusLabel(selected.visualStatus)}
              </div>
              <div className="hermes-cards">
                {selected.cards.map((card) => (
                  <article
                    key={`${card.boardId ?? ''}:${card.id.toString()}`}
                    className={`hermes-card ${card.status}`}
                  >
                    <div className="hermes-card-meta">
                      <span>
                        {card.boardLabel}
                        {card.sourceStale ? ' · stale data' : ''}
                      </span>
                      <span>{card.status}</span>
                    </div>
                    <h3>{card.title}</h3>
                    {card.status === 'running' && (
                      <p>
                        Heartbeat:{' '}
                        {card.heartbeat_state === 'live' ? 'proven live' : card.heartbeat_state}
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
            </>
          ) : (
            <div className="hermes-detail-empty">
              <span>↖</span>
              Click an avatar to inspect every active, review, and blocked card.
            </div>
          )}
        </aside>
        <nav className="hermes-roster" aria-label="Assignees">
          {agents.map((agent) => (
            <button
              key={agent.assignee}
              className={`hermes-avatar ${agent.visualStatus} ${selectedId === agent.id ? 'selected' : ''}`}
              onClick={() => selectAgent(agent.id)}
            >
              <span className="hermes-avatar-dot" />
              <span>
                <strong>{agent.assignee}</strong>
                <small>{statusLabel(agent.visualStatus)}</small>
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
