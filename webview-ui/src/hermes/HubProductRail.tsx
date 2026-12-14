import './hub-product-rail.css';

export function HubProductRail() {
  return (
    <a className="hub-return" data-product-entry="hub" href="/" aria-label="Retour au Hub" title="Retour au Hub">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 12H4m7-7-7 7 7 7" />
      </svg>
      <span>Le Hub</span>
    </a>
  );
}
