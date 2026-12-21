export function WebGLFallback() {
  return (
    <section role="alert">
      <h1>WebGL 2 indisponible</h1>
      <p>Activez l’accélération graphique puis rechargez cette page, ou revenez à la salle 2D.</p>
      <button onClick={() => location.reload()}>Réessayer</button>
    </section>
  );
}
