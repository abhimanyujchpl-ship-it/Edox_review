from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import os


class SpaHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        # Avoid stale shell HTML during quick rebuild/restart loops.
        if self.path.endswith(".html") or self.path == "/":
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            index_path = os.path.join(path, "index.html")
            if os.path.exists(index_path):
                return super().do_GET()
        if os.path.exists(path):
            return super().do_GET()
        self.path = "/index.html"
        return super().do_GET()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5514)
    parser.add_argument("--dir", default="dist")
    args = parser.parse_args()

    root = Path(args.dir).resolve()
    if not root.exists():
        raise FileNotFoundError(f"Build directory not found: {root}. Run `npm.cmd run build` first.")
    os.chdir(root)
    server = ThreadingHTTPServer((args.host, args.port), SpaHandler)
    server.serve_forever()


if __name__ == "__main__":
    main()
