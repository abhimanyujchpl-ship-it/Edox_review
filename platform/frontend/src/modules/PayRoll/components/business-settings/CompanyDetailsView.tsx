type CompanyDetailsViewProps = {
  readOnly: boolean;
};

export default function CompanyDetailsView({ readOnly }: CompanyDetailsViewProps) {
  if (!readOnly) return null;

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
      This workspace is read-only. You can view company details but cannot save changes.
    </section>
  );
}
