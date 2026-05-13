type SecondarySidebarPlaceholderProps = {
  title?: string;
};

export default function SecondarySidebarPlaceholder({ title = "Secondary Navigation" }: SecondarySidebarPlaceholderProps) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500">
      {title} placeholder
    </div>
  );
}
