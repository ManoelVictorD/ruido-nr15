import { useCallback, useEffect, useRef, useState } from "react";

type Estado = "normal" | "atencao" | "alerta" | "critico" | "falha";

interface Telemetry {
  db_a: number | null;
  leq_1min: number | null;
  dose_pct: number;
  nen_db: number | null;
  tempo_restante_min: number | null;
  estado: Estado;
  // Firmware real não envia cenário (null); simulador/demo enviam.
  cenario: string | null;
  ts: string;
}

interface NoiseEvent {
  tipo: string;
  detalhe: string;
  ts: string;
}

type Scenario = "escritorio" | "fabrica" | "pico" | "sensor-fault";

const STATE_LABEL: Record<Estado, string> = {
  normal: "Normal",
  atencao: "Atenção — nível de ação",
  alerta: "Alerta — acima do limite de 8 h",
  critico: "CRÍTICO — limite ultrapassado",
  falha: "Falha no sensor",
};

const SCENARIO_LABEL: Record<Scenario, string> = {
  escritorio: "Escritório",
  fabrica: "Chão de fábrica",
  pico: "Impactos / prensa",
  "sensor-fault": "Sensor desconectado",
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

function formatMinutes(min: number | null): string {
  if (min === null || min === undefined) return "—";
  if (min === 0) return "0 min";
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h${m > 0 ? ` ${m}min` : ""}`;
}

/** Medidor semicircular do nível estimado em dB (SEM ponderação A — o
 * sensor não tem filtro A), 30–120 dB. Cores por faixa (SVG attrs). */
function Gauge({ value }: { value: number | null }) {
  const min = 30;
  const max = 120;
  const v = value === null ? min : Math.min(max, Math.max(min, value));
  const angle = Math.PI * (1 - (v - min) / (max - min)); // π (esq) → 0 (dir)
  const cx = 110;
  const cy = 105;
  const r = 88;
  const nx = cx + r * Math.cos(angle);
  const ny = cy - r * Math.sin(angle);
  const arc = (from: number, to: number) => {
    const a0 = Math.PI * (1 - (from - min) / (max - min));
    const a1 = Math.PI * (1 - (to - min) / (max - min));
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy - r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy - r * Math.sin(a1);
    return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  };
  const needleColor = value === null ? "#78716c" : value >= 90 ? "#ef4444" : value >= 85 ? "#d97706" : "#292524";
  return (
    <svg viewBox="0 0 220 118" className="gauge" role="img" aria-label={`medidor de ruído: ${value === null ? "sem leitura" : `${value} dB estimado, sem ponderação A`}`}>
      <path d={arc(30, 80)} fill="none" stroke="#a8a29e" strokeWidth="10" strokeLinecap="round" />
      <path d={arc(80, 85)} fill="none" stroke="#d97706" strokeWidth="10" strokeLinecap="round" />
      <path d={arc(85, 90)} fill="none" stroke="#ef4444" strokeWidth="10" strokeLinecap="round" />
      <path d={arc(90, 120)} fill="none" stroke="#991b1b" strokeWidth="10" strokeLinecap="round" />
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke={needleColor} strokeWidth="3" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="6" fill={needleColor} />
      <text x="14" y="115" className="gauge-tick">30</text>
      <text x="104" y="14" className="gauge-tick">75</text>
      <text x="196" y="115" className="gauge-tick">120</text>
    </svg>
  );
}

function HistoryChart({ points }: { points: Array<number | null> }) {
  const vals = points.filter((p): p is number => p !== null);
  if (vals.length < 2) return <div className="chart-empty">aguardando dados…</div>;
  const w = 600;
  const h = 140;
  const min = 30;
  const max = 120;
  const y = (v: number) => h - 8 - ((v - min) / (max - min)) * (h - 16);
  const x = (i: number) => (i / (points.length - 1)) * w;
  const d = points
    .map((p, i) => (p === null ? null : `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p).toFixed(1)}`))
    .filter(Boolean)
    .join(" ");
  const y85 = y(85);
  const y90 = y(90);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="chart" role="img" aria-label="histórico de nível de ruído">
      <line x1="0" y1={y85} x2={w} y2={y85} stroke="#d97706" strokeWidth="1" strokeDasharray="6 4" />
      <line x1="0" y1={y90} x2={w} y2={y90} stroke="#ef4444" strokeWidth="1" strokeDasharray="6 4" />
      <text x="6" y={y85 + 14} className="chart-label">85 dB(A) — limite NR-15 (8 h)</text>
      <text x={w - 6} y={y90 - 4} textAnchor="end" className="chart-label">90 dB(A)</text>
      <path d={d} fill="none" stroke="#292524" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function App() {
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [events, setEvents] = useState<NoiseEvent[]>([]);
  const [history, setHistory] = useState<Telemetry[]>([]);
  const [mode, setMode] = useState("demonstracao");
  const [scenario, setScenario] = useState<Scenario | null>("fabrica");
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);
  // Token do painel só em memória (ESP-08/13): nunca em storage em claro.
  const panelToken = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([
        fetch("/api/state").then((r) => r.json()),
        fetch("/api/history").then((r) => r.json()),
      ]);
      if (s.telemetry) setTelemetry(s.telemetry);
      if (s.events) setEvents(s.events);
      if (s.modo) setMode(s.modo);
      // Em modo MQTT o cenário pode ser null (hardware real não tem cenário).
      setScenario(s.cenario ?? null);
      if (h.history) setHistory(h.history);
    } catch {
      // Sem servidor: o painel mostra o aviso de "sem dados".
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  }, [refresh]);

  async function command(acao: string, valor?: string) {
    setLoading(true);
    setMsg("");
    try {
      // Se o servidor exige PANEL_TOKEN, pede uma vez e guarda só em memória.
      const send = (token: string | null) =>
        fetch("/api/command", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { "x-panel-token": token } : {}),
          },
          body: JSON.stringify({ acao, valor }),
        });
      let r = await send(panelToken.current);
      if (r.status === 401) {
        const token = window.prompt("Token do painel (PANEL_TOKEN):");
        if (token) {
          panelToken.current = token;
          r = await send(token);
        }
      }
      const data = await r.json();
      setMsg(r.ok ? `Comando enviado: ${acao}${valor ? ` (${valor})` : ""} (${data.via ?? ""})` : `Erro: ${data.error ?? "falha"}`);
    } catch {
      setMsg("Erro: painel sem conexão com o servidor.");
    } finally {
      setLoading(false);
      refresh();
    }
  }

  const estado: Estado = telemetry?.estado ?? "normal";
  const hasData = telemetry !== null;
  const dose = telemetry?.dose_pct ?? 0;
  // "Crítico" tem duas causas — dose ≥ 100% ou nível ≥ 90 dB (est.) sustentado.
  // O rótulo diz qual é, para não contradizer a dose exibida ao lado.
  const estadoLabel =
    estado === "critico"
      ? dose >= 100
        ? "CRÍTICO — dose acima do limite"
        : "CRÍTICO — nível acima de 90 dB (est.)"
      : STATE_LABEL[estado];
  const doseClass = dose >= 100 ? "dose-critico" : dose >= 50 ? "dose-alerta" : "dose-ok";
  const dbPoints = history.map((h) => h.db_a);

  return (
    <div className="page">
      <div className="hazard" aria-hidden="true" />
      <div className="disclaimer" role="alert">
        <strong>MEDIÇÃO INDICATIVA — NÃO É DOSÍMETRO CERTIFICADO.</strong> Este painel mostra a
        dose de ruído medida por um sensor caseiro (microfone + ESP32, sem calibração
        rastreável e <strong>sem filtro de ponderação A</strong> — os valores são dB
        estimados, não dB(A) medidos). O relatório é um <strong>auxílio indicativo</strong> e{" "}
        <strong>não substitui a medição certificada</strong> (dosímetro calibrado, NHO-01)
        para fins legais, laudos ou perícias.
      </div>

      <header className="header">
        <div className="brand">
          <svg viewBox="0 0 48 48" className="logo" aria-hidden="true">
            <rect x="4" y="18" width="10" height="12" rx="2" fill="#292524" />
            <path d="M16 22 Q22 16 22 24 Q22 32 16 28" fill="none" stroke="#ef4444" strokeWidth="3" strokeLinecap="round" />
            <path d="M24 18 Q32 12 32 24 Q32 36 24 30" fill="none" stroke="#ef4444" strokeWidth="3" strokeLinecap="round" />
            <path d="M32 14 Q42 8 42 24 Q42 40 32 34" fill="none" stroke="#78716c" strokeWidth="3" strokeLinecap="round" />
          </svg>
          <div>
            <h1>RUÍDO NR-15</h1>
            <p>Dose de ruído ocupacional · Anexo 1 da NR-15 · NEN (NHO-01)</p>
          </div>
        </div>
        <div className={`state-badge state-${estado}`}>
          <span className="dot" />
          {hasData ? estadoLabel : "Sem dados — aguardando sensor ou simulador"}
        </div>
      </header>

      {!hasData && (
        <p className="hint" role="status" aria-busy="true">
          Carregando a telemetria… aguardando a primeira leitura do sensor ou do simulador.
        </p>
      )}
      <div className="mode-line">
        <span>Modo: <strong>{mode === "mqtt" ? "MQTT (ESP32 / simulador)" : "Demonstração (sensor virtual)"}</strong></span>
        <span>Cenário: <strong>{scenario ? SCENARIO_LABEL[scenario] : "— (hardware real)"}</strong></span>
        <span>Última leitura: <strong>{telemetry ? formatTime(telemetry.ts) : "—"}</strong></span>
      </div>

      <main className="grid">
        <section className="card card-gauge">
          <h2>Nível instantâneo</h2>
          <Gauge value={telemetry?.db_a ?? null} />
          <div className="big-db">
            {telemetry?.db_a === null || telemetry?.db_a === undefined ? "—" : telemetry.db_a.toFixed(1)}
            <span className="unit"> dB (est.)</span>
          </div>
          <div className="kv">
            <div><span>Leq (1 min)</span><strong>{telemetry?.leq_1min == null ? "—" : `${telemetry.leq_1min.toFixed(1)} dB (est.)`}</strong></div>
            <div><span>NEN (jornada)</span><strong>{telemetry?.nen_db == null ? "—" : `${telemetry.nen_db.toFixed(1)} dB (est.)`}</strong></div>
            <div><span>Limite 8 h (NR-15)</span><strong>85 dB(A)</strong></div>
          </div>
        </section>

        <section className="card card-dose">
          <h2>Dose acumulada (NR-15)</h2>
          <div className={`dose-big ${doseClass}`}>{dose.toFixed(1)}<span className="unit"> %</span></div>
          <svg viewBox="0 0 100 12" preserveAspectRatio="none" className="dose-bar-svg" role="progressbar" aria-valuenow={Math.min(100, dose)} aria-valuemin={0} aria-valuemax={100}>
            <rect x="0" y="0" width="100" height="12" className="dose-track" />
            <rect x="0" y="0" width={Math.min(100, dose)} height="12" className={`dose-fill-svg ${doseClass}`} />
          </svg>
          <div className="kv">
            <div><span>Tempo restante neste nível</span><strong>{formatMinutes(telemetry?.tempo_restante_min ?? null)}</strong></div>
            <div><span>Status da dose</span><strong>{dose >= 100 ? "ACIMA DO LIMITE" : dose >= 50 ? "Metade do limite" : "Dentro do limite"}</strong></div>
          </div>
          <p className="hint">Dose = 100 × Σ (tempo no nível ÷ tempo máximo permitido). 100% = limite da NR-15 atingido.</p>
          <div className="actions">
            <button disabled={loading} onClick={() => command("silenciar")}>Silenciar buzzer (5 min)</button>
            <button disabled={loading} onClick={() => command("resetar_dose")}>Zerar dose (novo turno)</button>
          </div>
        </section>

        <section className="card card-chart">
          <h2>Histórico — nível de ruído</h2>
          <HistoryChart points={dbPoints} />
          <div className="kv">
            <div><span>Amostras</span><strong>{history.length}</strong></div>
            <div><span>Máximo do período</span><strong>{dbPoints.filter((p): p is number => p !== null).length ? `${Math.max(...dbPoints.filter((p): p is number => p !== null)).toFixed(1)} dB (est.)` : "—"}</strong></div>
          </div>
        </section>

        <section className="card card-scenarios">
          <h2>Simulador — cenário</h2>
          <p className="hint">Troca o sensor virtual (demonstração) ou envia o comando ao simulador via MQTT.</p>
          <div className="scenario-buttons">
            {(Object.keys(SCENARIO_LABEL) as Scenario[]).map((s) => (
              <button key={s} disabled={loading || scenario === s} className={scenario === s ? "active" : ""} onClick={() => command("cenario", s)}>
                {SCENARIO_LABEL[s]}
              </button>
            ))}
          </div>
          {msg && <p className="msg" role={msg.startsWith("Erro") ? "alert" : "status"}>{msg}</p>}
        </section>

        <section className="card card-report">
          <h2>Relatório NR-15</h2>
          <p className="hint">Relatório da janela de amostras retidas (início/fim rotulados no relatório): exposição por faixa, Leq, NEN, dose total e a tabela de limites do Anexo 1 — com a ressalva de medição não certificada.</p>
          <div className="report-buttons">
            <a className="btn" href="/api/report?format=html" target="_blank" rel="noreferrer">Abrir relatório (HTML)</a>
            <a className="btn" href="/api/report?format=csv" download>Baixar CSV</a>
            <a className="btn" href="/api/report?format=json" target="_blank" rel="noreferrer">Baixar JSON</a>
          </div>
        </section>

        <section className="card card-events">
          <h2>Eventos</h2>
          {events.length === 0 ? (
            <p className="hint">Nenhum evento ainda.</p>
          ) : (
            <ul className="events">
              {events.map((e, i) => (
                <li key={`${e.ts}-${i}`}>
                  <span className="ev-time">{formatTime(e.ts)}</span>
                  <span className="ev-type">{e.tipo}</span>
                  <span className="ev-detail">{e.detalhe}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="footer">
        <span>ruido-nr15 · ESP32 + MQTT + painel local · sem nuvem, sem conta</span>
        <span>NR-15 Anexo 1 · NEN conforme NHO-01 · nível de ação 80 dB(A)</span>
      </footer>
    </div>
  );
}
