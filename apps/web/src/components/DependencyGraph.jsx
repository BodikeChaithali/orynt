import dagre from "@dagrejs/dagre";
import { Background, Controls, MarkerType, MiniMap, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { AlertTriangle, Loader2, Network } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { langColor } from "../lib/format";
import SpotlightCard from "./SpotlightCard";

const W = 200;
const H = 40;

/** Layered left-to-right layout: a file sits to the left of the files it depends on. */
function layout(nodes, edges) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 22, ranksep: 90 });
  g.setDefaultEdgeLabel(() => ({}));
  nodes.forEach((n) => g.setNode(n.id, { width: W, height: H }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  return new Map(nodes.map((n) => { const p = g.node(n.id); return [n.id, { x: p.x - W / 2, y: p.y - H / 2 }]; }));
}

const depthColor = (d) => (d <= 1 ? "#fb7185" : d === 2 ? "#fb923c" : "#facc15");

export default function DependencyGraph({ repo }) {
  const [folder, setFolder] = useState("");
  const [limit, setLimit] = useState(120);
  const [isolated, setIsolated] = useState(false);
  const [graph, setGraph] = useState(null);
  const [cycles, setCycles] = useState({ total: 0, cycles: [] });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null); // { id, path }
  const [detail, setDetail] = useState(null);     // { impact, neighbors } | { failed: true }
  const [version, setVersion] = useState(0);      // bumps when data changes so React Flow re-fits the view

  // the graph (debounced while the folder filter is typed)
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      const params = new URLSearchParams({ limit: String(limit), isolated: String(isolated) });
      if (folder.trim()) params.set("path", folder.trim());
      api
        .get(`/repos/${repo.id}/graph/files?${params}`)
        .then((d) => { if (alive) { setGraph(d); setError(null); setSelected(null); setVersion((v) => v + 1); } })
        .catch((e) => { if (alive) setError(e.message || "Could not load the graph"); })
        .finally(() => { if (alive) setLoading(false); });
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [repo.id, repo.updatedAt, folder, limit, isolated]);

  useEffect(() => {
    api.get(`/repos/${repo.id}/graph/cycles`).then(setCycles).catch(() => {});
  }, [repo.id, repo.updatedAt]);

  // impact and neighbours of the selected file
  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    let alive = true;
    setDetail(null);
    const p = encodeURIComponent(selected.path);
    Promise.all([
      api.get(`/repos/${repo.id}/graph/impact?path=${p}&depth=4`),
      api.get(`/repos/${repo.id}/graph/neighbors?path=${p}`),
    ])
      .then(([impact, neighbors]) => alive && setDetail({ impact, neighbors }))
      .catch(() => alive && setDetail({ failed: true }));
    return () => { alive = false; };
  }, [repo.id, selected?.path]);

  const impactById = useMemo(() => new Map((detail?.impact?.affected ?? []).map((a) => [a.id, a.depth])), [detail]);
  const cycleIds = useMemo(() => new Set(cycles.cycles.flatMap((c) => c.files.map((f) => f.id))), [cycles]);

  const { rfNodes, rfEdges } = useMemo(() => {
    if (!graph) return { rfNodes: [], rfEdges: [] };
    const pos = layout(graph.nodes, graph.edges);
    const hot = (id) => id === selected?.id || impactById.has(id);

    const rfNodes = graph.nodes.map((n) => {
      const depth = impactById.get(n.id);
      const isSel = n.id === selected?.id;
      const dim = Boolean(selected) && !isSel && depth === undefined;
      const border = isSel ? "#22D3EE" : depth !== undefined ? depthColor(depth) : cycleIds.has(n.id) ? "#facc15" : "rgba(255,255,255,0.12)";
      return {
        id: n.id,
        position: pos.get(n.id),
        sourcePosition: "right",
        targetPosition: "left",
        data: {
          path: n.path,
          label: (
            <div className="flex items-center gap-2 text-left" title={`${n.path} · ${n.dependents} dependents · ${n.dependencies} dependencies`}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: langColor(n.language) }} />
              <span className="truncate font-mono text-[11px]">{n.label}</span>
            </div>
          ),
        },
        style: {
          width: W, height: H, display: "flex", alignItems: "center", padding: "0 10px",
          background: "rgba(20,26,51,0.92)", color: "#F8FAFC", borderRadius: 10,
          border: `${isSel || depth !== undefined ? 2 : 1}px solid ${border}`,
          opacity: dim ? 0.3 : 1,
          boxShadow: isSel ? "0 0 18px rgba(34,211,238,0.4)" : depth !== undefined ? `0 0 12px ${depthColor(depth)}55` : "none",
        },
      };
    });

    const rfEdges = graph.edges.map((e) => {
      const on = Boolean(selected) && hot(e.target) && impactById.has(e.source);
      const color = on ? "#fb7185" : "rgba(148,163,184,0.35)";
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        animated: on,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
        style: { stroke: color, strokeWidth: on ? 2 : Math.min(1 + Math.log2(e.weight), 3), opacity: selected && !on ? 0.25 : 1 },
      };
    });
    return { rfNodes, rfEdges };
  }, [graph, selected, impactById, cycleIds]);

  const byId = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.path, n])), [graph]);
  const pick = (path) => { const n = byId.get(path); if (n) setSelected({ id: n.id, path: n.path }); };

  const impact = detail?.impact;
  const neighbors = detail?.neighbors;
  const empty = graph && graph.nodes.length === 0;

  return (
    <SpotlightCard className="p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-pulse/20 to-trace/20 text-trace"><Network size={20} /></div>
          <div>
            <h2 className="font-semibold text-white">Dependency graph</h2>
            <p className="text-xs text-slate-500">
              {graph ? `${graph.totals.shown} of ${graph.totals.connected} connected files · ${graph.totals.edges} links` : "Loading…"}
              {graph?.truncated && " · showing the most connected"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input !w-40 !py-2 text-xs" placeholder="Folder, e.g. src/" value={folder} onChange={(e) => setFolder(e.target.value)} />
          <select className="input !w-auto !py-2 text-xs" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {[60, 120, 250].map((n) => <option key={n} value={n}>{n} files</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-xs text-slate-400">
            <input type="checkbox" checked={isolated} onChange={(e) => setIsolated(e.target.checked)} /> isolated
          </label>
          {loading && <Loader2 size={15} className="animate-spin text-trace" />}
        </div>
      </div>

      {cycles.total > 0 && (
        <p className="mb-3 flex items-center gap-2 rounded-lg border border-yellow-400/20 bg-yellow-400/5 p-3 text-xs text-yellow-200">
          <AlertTriangle size={14} /> {cycles.total} circular dependency group{cycles.total === 1 ? "" : "s"} (yellow outline). Largest: {cycles.cycles[0].size} files.
        </p>
      )}
      {error && <p className="mb-3 rounded-lg border border-ember/20 bg-ember/5 p-3 text-sm text-ember">{error}</p>}

      {empty ? (
        <p className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-slate-400">
          No file dependencies found{folder ? " in this folder" : ""}. Rebuild the code intelligence, or tick “isolated”.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="h-[560px] overflow-hidden rounded-xl border border-white/5 bg-ink-950/60">
            <ReactFlow
              key={version}
              nodes={rfNodes}
              edges={rfEdges}
              colorMode="dark"
              fitView
              minZoom={0.05}
              maxZoom={1.5}
              nodesConnectable={false}
              onNodeClick={(_, node) => setSelected({ id: node.id, path: node.data.path })}
              onPaneClick={() => setSelected(null)}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#1d2545" gap={24} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeColor={(n) => (n.id === selected?.id ? "#22D3EE" : impactById.has(n.id) ? depthColor(impactById.get(n.id)) : "#3B82F6")} maskColor="rgba(8,11,24,0.7)" />
            </ReactFlow>
          </div>

          <div className="max-h-[560px] overflow-auto rounded-xl border border-white/5 p-4 text-sm">
            {!selected && (
              <p className="text-slate-400">
                Click a file to see what breaks if you change it. An arrow <span className="font-mono text-slate-300">A → B</span> means A depends on B.
              </p>
            )}
            {selected && !detail && <div className="h-24 animate-pulse rounded-lg bg-white/5" />}
            {detail?.failed && <p className="text-ember">Could not load details for this file.</p>}
            {impact && neighbors && (
              <div className="space-y-4">
                <div>
                  <p className="break-all font-mono text-xs text-trace">{selected.path}</p>
                  <p className="mt-2 text-slate-300">
                    Changing it can affect <b className="text-white">{impact.total}</b> file{impact.total === 1 ? "" : "s"}
                    {impact.total > 0 && <> ({impact.percentOfRepo}% of the repository)</>}.
                    {impact.deeper && " More exist beyond 4 steps."}
                  </p>
                  {impact.total > 0 && (
                    <p className="mt-1 text-xs text-slate-500">
                      {Object.entries(impact.byDepth).map(([d, n]) => `${n} at ${d} step${d === "1" ? "" : "s"}`).join(" · ")}
                    </p>
                  )}
                </div>

                {impact.affected.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">Affected files</p>
                    <ul className="space-y-1">
                      {impact.affected.slice(0, 40).map((a) => (
                        <li key={a.id}>
                          <button onClick={() => pick(a.path)} disabled={!byId.has(a.path)} className="flex w-full items-center gap-2 text-left font-mono text-[11px] text-slate-300 hover:text-white disabled:cursor-default disabled:hover:text-slate-300">
                            <span className="w-5 shrink-0 rounded text-center text-[10px] text-ink-950" style={{ background: depthColor(a.depth) }}>{a.depth}</span>
                            <span className="truncate">{a.path}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div>
                  <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-500">Depends on ({neighbors.dependencies.length})</p>
                  <ul className="space-y-1 font-mono text-[11px] text-slate-400">
                    {neighbors.dependencies.slice(0, 15).map((d) => <li key={d.id} className="truncate">{d.path}</li>)}
                    {neighbors.dependencies.length === 0 && <li className="text-slate-600">no repository files</li>}
                  </ul>
                  {neighbors.packages.length > 0 && (
                    <p className="mt-2 text-[11px] text-slate-500">Packages: {neighbors.packages.map((p) => p.source).join(", ")}</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </SpotlightCard>
  );
}