export function Settings() {
  return (
    <section className="page">
      <h1 className="page-title">Settings / Admin Profile</h1>
      <p className="page-subtitle">Configuration view for master admin identity and security defaults.</p>

      <section className="card form-card">
        <h2 className="section-title">Profile</h2>
        <div className="grid-form">
          <div className="form-field">
            <label className="field-label">Display Name</label>
            <input value="Master Admin" disabled />
          </div>
          <div className="form-field">
            <label className="field-label">Role</label>
            <input value="MASTER_ADMIN" disabled />
          </div>
        </div>
      </section>

      <section className="card form-card">
        <h2 className="section-title">Security</h2>
        <p className="page-subtitle">Password reset and OTP controls are managed from the auth screens.</p>
      </section>
    </section>
  );
}
