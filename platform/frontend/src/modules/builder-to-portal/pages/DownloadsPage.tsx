import { useEffect, useState } from "react";
import { Download } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import SimpleTable, { type TableColumn } from "../components/tables/SimpleTable";
import type { BuilderDownloadItem } from "../types/builderTypes";
import { formatDateTime } from "../utils/formatters";

export default function DownloadsPage() {
  const { error: showError } = useToast();
  const [items, setItems] = useState<BuilderDownloadItem[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadDownloads() {
    setLoading(true);
    try {
      setItems(await builderToPortalApi.listDownloads());
    } catch (loadError) {
      showError(loadError instanceof Error ? loadError.message : "Failed to load download records");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDownloads();
  }, []);

  const columns: TableColumn<BuilderDownloadItem>[] = [
    { key: "id", header: "ID", render: (row) => row.id },
    { key: "run_id", header: "Run", render: (row) => `#${row.run_id}` },
    { key: "output_type", header: "Type", render: (row) => row.output_type },
    { key: "output_key", header: "Key", render: (row) => row.output_key },
    { key: "file_name", header: "File Name", render: (row) => row.file_name || "-" },
    { key: "mime_type", header: "Mime", render: (row) => row.mime_type || "-" },
    { key: "created_at", header: "Created", render: (row) => formatDateTime(row.created_at) },
    {
      key: "download",
      header: "Download",
      render: (row) => (
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
          onClick={async () => {
            try {
              const response = await builderToPortalApi.getDownloadLink(row.id);
              window.open(response.url, "_blank", "noopener,noreferrer");
            } catch (downloadError) {
              showError(downloadError instanceof Error ? downloadError.message : "Failed to resolve download link");
            }
          }}
        >
          <Download className="w-3.5 h-3.5" />
          Open
        </button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Downloads / Outputs"
        description="Browse generated files, artifacts, and extracted output records from workflow runs in one place."
        chips={["Output Library", "Secure Open Links"]}
      />
      <PanelCard title="Downloads and Files">
        <SimpleTable
          columns={columns}
          rows={items}
          emptyMessage={loading ? "Loading downloads..." : "No downloads or output files found."}
        />
      </PanelCard>
    </div>
  );
}
