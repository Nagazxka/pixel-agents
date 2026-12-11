import fs from 'node:fs';
import path from 'node:path';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { HubProductRail } from '../src/hermes/HubProductRail.js';

const sourceRoot = path.resolve(import.meta.dirname, '../src/hermes');

describe('hub-room product rail', () => {
  it('renders exactly the active room then the Hub document link', () => {
    const markup = renderToStaticMarkup(createElement(HubProductRail));
    const entries = [...markup.matchAll(/data-product-entry="([^"]+)"/g)].map((match) => match[1]);

    expect(markup).toContain('aria-label="Solistern"');
    expect(markup).toContain('>S.</');
    expect(entries).toEqual(['room', 'hub']);
    expect(markup).toContain('aria-label="Salle des agents"');
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain('href="./"');
    expect(markup).toContain('aria-label="Le Hub"');
    expect(markup).toContain('href="/"');
    expect(markup).not.toContain('aria-describedby');
    expect(markup.match(/aria-hidden="true"/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('uses the frozen rail tokens, accessible targets and compact breakpoint', () => {
    const css = fs.readFileSync(path.join(sourceRoot, 'hub-product-rail.css'), 'utf8');

    expect(css).toMatch(/--hub-product-rail-width:\s*64px/);
    expect(css).toMatch(/background:\s*#f1f0fa/i);
    expect(css).toMatch(/border[^;]*#e4e2f0/i);
    expect(css).toMatch(/min-(?:inline-size|width):\s*44px/);
    expect(css).toMatch(/min-(?:block-size|height):\s*44px/);
    expect(css).toMatch(/@media\s*\(max-width:\s*760px\)/);
    expect(css).toMatch(/--hub-product-rail-width:\s*52px/);
    expect(css).toMatch(
      /\.hub-product-rail__item:is\(:hover,\s*:focus-visible\)[^{]*\{[^}]*opacity:\s*1\s*!important/s,
    );
  });

  it('wraps only the hub-room app and preserves the relative feed', () => {
    const entry = fs.readFileSync(path.join(sourceRoot, 'room-main.tsx'), 'utf8');

    expect(entry).toContain('<HubRoomLayout>');
    expect(entry).toContain('<HermesApp feedEndpoint="./feed" />');
    expect(entry).toContain('</HubRoomLayout>');
  });
});
