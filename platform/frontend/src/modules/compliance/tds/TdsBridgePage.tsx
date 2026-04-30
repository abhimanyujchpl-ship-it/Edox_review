import { useLocation } from "react-router-dom";

import { TDS_APP_BASE_URL, TDS_LAUNCHER_TILES, getTdsEmbedPath } from "./tdsNavigation";

function normalizePath(pathname: string) {
  return pathname.replace(/\/+$/, "") || "/module/compliance/tds";
}

export default function TdsBridgePage() {
  const location = useLocation();
  const normalizedPath = normalizePath(location.pathname);

  const activeTile = TDS_LAUNCHER_TILES.find((tile) => normalizePath(tile.route) === normalizedPath) || TDS_LAUNCHER_TILES[0];
  const embedUrl = `${TDS_APP_BASE_URL}${getTdsEmbedPath(normalizedPath)}`;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <iframe
        title={`Compliance TDS ${activeTile.title}`}
        src={embedUrl}
        className="h-[calc(100vh-9rem)] min-h-[42rem] w-full bg-white"
      />
    </div>
  );
}
