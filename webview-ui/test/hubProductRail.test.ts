import fs from 'node:fs';
import path from 'node:path';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { HubProductRail } from '../src/hermes/HubProductRail.js';

const sourceRoot = path.resolve(import.meta.dirname, '../src/hermes');

describe('hub-room navigation', () => {
  it('renders only the Hub return link', () => {
    const markup = renderToStaticMarkup(createElement(HubProductRail));
    expect(markup.match(/<a /g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Retour au Hub"');
    expect(markup).toContain('href="/"');
    expect(markup).toContain('Le Hub');
    expect(markup).not.toContain('>S.</');
  });

  it('keeps the return control in the private room header', () => {
    const entry = fs.readFileSync(path.join(sourceRoot, 'room-main.tsx'), 'utf8');
    expect(entry).toContain('feedEndpoint="./feed"');
    expect(entry).toContain('headerLink={<HubProductRail />}');
    const css = fs.readFileSync(path.join(sourceRoot, 'hub-product-rail.css'), 'utf8');
    expect(css).toContain('min-height: 44px');
    expect(css).not.toContain('--hub-product-rail-width');
  });
});
