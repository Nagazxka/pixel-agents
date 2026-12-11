import './hub-product-rail.css';

import type { ReactNode } from 'react';

function RoomIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
      <path d="M4 5.5h16v13H4zM8 9h3v3H8zm5 0h3v3h-3zM8 14h8" />
    </svg>
  );
}

function HubIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
      <path d="M5 6h14v12H5zM8 9h8M8 12h8M8 15h5" />
    </svg>
  );
}

export function HubProductRail() {
  return (
    <nav className="hub-product-rail" aria-label="Produits du Hub">
      <span className="hub-product-rail__brand" aria-label="Solistern">S.</span>
      <a
        className="hub-product-rail__item is-active"
        data-product-entry="room"
        href="./"
        aria-current="page"
        aria-label="Salle des agents"
      >
        <RoomIcon />
        <span className="hub-product-rail__tooltip" aria-hidden="true">
          Salle des agents
        </span>
      </a>
      <a
        className="hub-product-rail__item"
        data-product-entry="hub"
        href="/"
        aria-label="Le Hub"
      >
        <HubIcon />
        <span className="hub-product-rail__tooltip" aria-hidden="true">
          Le Hub
        </span>
      </a>
    </nav>
  );
}

export function HubRoomLayout({ children }: { children: ReactNode }) {
  return (
    <div className="hub-room-layout">
      <HubProductRail />
      <div className="hub-room-layout__content">{children}</div>
    </div>
  );
}
