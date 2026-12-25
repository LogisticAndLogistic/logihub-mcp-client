# LogiHub MCP Client

A small web page to test the LogiHub MCP server. Plain HTML, CSS and JavaScript: nothing to install.

1. Start the backend (`npm run dev` in `hevar-logihub-backend`).
2. In this folder run `python3 -m http.server 5500` and open http://localhost:5500
3. Paste the `MCP_ADMIN_TOKEN` from the backend `.env` and click **Connect**.

The page sends `initialize`, `tools/list` and `tools/call` to the MCP server. New tools appear automatically.
The token stays in the page only and is lost on refresh. Do not hard-code it here.
