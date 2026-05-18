import "../../rent/tracker-rent.css";

export default function FixedAssetsPageFrame({ title }) {
  return (
    <main className="content-area">
      <section className="panel-card">
        <div className="section-head">
          <h1>{title}</h1>
          <p className="muted">Phase 1 setup complete. FAR page scaffold is ready.</p>
        </div>
      </section>
    </main>
  );
}
