import { useEffect, useRef, useState } from "react";
import { STRINGS } from "./strings.js";
import "./App.css";

const API_URL = "http://localhost:3013/api/a2a/stream";
const AGENTS = ["search", "budget", "itinerary"];
const PERIODS = ["morning", "afternoon", "evening"];
const CATEGORIES = ["accommodation", "food", "transport", "activities", "misc"];
const LIMITS = { days: [1, 14], budget: [100, 1000000], people: [1, 20] };
const IDLE = { search: "pending", budget: "pending", itinerary: "pending" };

function firstLanguage() {
  try {
    const saved = localStorage.getItem("lang");
    if (saved === "ar" || saved === "en") return saved;
  } catch {
    // Storage can be blocked; the browser's language decides then.
  }
  return navigator.language?.startsWith("ar") ? "ar" : "en";
}

/** The last plan, kept in this browser so that a refresh doesn't lose it. */
function savedPlan() {
  try {
    const plan = JSON.parse(localStorage.getItem("lastPlan"));
    return plan?.trip && STRINGS[plan.lang] && plan.data?.days?.length > 0
      ? plan
      : null;
  } catch {
    return null;
  }
}

function savePlan(plan) {
  try {
    if (plan) localStorage.setItem("lastPlan", JSON.stringify(plan));
    else localStorage.removeItem("lastPlan");
  } catch {
    // Not saved; the plan still shows until the page is closed.
  }
}

const isFree = (cost) =>
  /^\$?\s*0+(\.0+)?\s*\$?$/.test(String(cost ?? "").trim());

function clamp(value, [min, max]) {
  return Math.min(max, Math.max(min, Math.round(Number(value)) || min));
}

const money = (value) => `$${(Number(value) || 0).toLocaleString("en-US")}`;

function Progress({ statuses, t }) {
  return (
    <ol className="progress" aria-live="polite">
      {AGENTS.map((name) => (
        <li key={name} className={`step step--${statuses[name]}`}>
          <span className="stepMark" aria-hidden="true" />
          <span className="stepName">{t.steps[name]}</span>
          <span className="stepStatus">{t.status[statuses[name]]}</span>
        </li>
      ))}
    </ol>
  );
}

function ProtocolLog({ events, t }) {
  const boxRef = useRef(null);

  // Scroll inside the box only, so the page itself never jumps.
  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [events]);

  return (
    <details className="log">
      <summary>{t.showLog}</summary>
      <div className="logBody" dir="ltr" ref={boxRef}>
        {events.map((e, i) => (
          <div key={i}>
            {e.time} [{e.type}] {e.text}
          </div>
        ))}
      </div>
    </details>
  );
}

function Fact({ label, value }) {
  if (!value) return null;
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** One place: its name as the heading, everything about it underneath. */
function Place({ period, slot, destination, t }) {
  const name = slot.place || slot.activity;
  const mapQuery = [slot.place, slot.location, destination]
    .filter(Boolean)
    .join(", ");

  return (
    <li className="place">
      <p className="placeTime">{t[period]}</p>
      <h4 className="placeName">{name}</h4>
      {slot.place && slot.activity && (
        <p className="placeText">{slot.activity}</p>
      )}
      <dl className="facts">
        <Fact label={t.where} value={slot.location} />
        <Fact label={t.duration} value={slot.duration} />
        <Fact label={t.cost} value={isFree(slot.cost) ? t.free : slot.cost} />
      </dl>
      {slot.tip && (
        <p className="placeTip">
          <strong>{t.tip}:</strong> {slot.tip}
        </p>
      )}
      <a
        className="mapLink"
        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`}
        target="_blank"
        rel="noreferrer"
      >
        {t.openMap}
      </a>
    </li>
  );
}

function DayPlaces({ day, destination, t }) {
  return (
    <ol className="places">
      {PERIODS.filter((p) => day[p]).map((p) => (
        <Place
          key={p}
          period={p}
          slot={day[p]}
          destination={destination}
          t={t}
        />
      ))}
    </ol>
  );
}

/** Every day in full, for paper and PDF only; the screen shows one day at a time. */
function PrintedDays({ days, destination, t }) {
  return (
    <div className="printedDays">
      {days.map((day, i) => (
        <section key={i}>
          <h3>
            {t.day} {i + 1}: {day.title}
          </h3>
          <DayPlaces day={day} destination={destination} t={t} />
        </section>
      ))}
    </div>
  );
}

function Days({ days, destination, t }) {
  const [index, setIndex] = useState(0);
  const headingRef = useRef(null);
  const day = days[index];

  const goTo = (next) => {
    setIndex(next);
    headingRef.current?.scrollIntoView({ block: "start" });
  };

  return (
    <section className="days">
      <nav className="dayNav" aria-label={t.dayNav} ref={headingRef}>
        {days.map((d, i) => (
          <button
            key={i}
            type="button"
            className="dayButton"
            aria-current={i === index ? "true" : undefined}
            onClick={() => setIndex(i)}
          >
            {t.day} {i + 1}
          </button>
        ))}
      </nav>
      <div className="dayPlan" key={index}>
        <h3 className="dayTitle">{day.title}</h3>
        <DayPlaces day={day} destination={destination} t={t} />
      </div>
      {days.length > 1 && (
        <div className="dayMoves">
          <button
            type="button"
            className="quietButton"
            disabled={index === 0}
            onClick={() => goTo(index - 1)}
          >
            {t.previousDay}
          </button>
          <button
            type="button"
            className="quietButton"
            disabled={index === days.length - 1}
            onClick={() => goTo(index + 1)}
          >
            {t.nextDay}
          </button>
        </div>
      )}
    </section>
  );
}

function Costs({ budget, t }) {
  const sum = CATEGORIES.reduce((s, key) => s + (Number(budget[key]) || 0), 0);
  const total = Number(budget.total) || sum;
  const max = Math.max(...CATEGORIES.map((key) => Number(budget[key]) || 0), 1);

  return (
    <section className="block">
      <h3 className="blockTitle">{t.costs}</h3>
      <dl className="costs">
        {CATEGORIES.map((key) => (
          <div key={key} className="costRow">
            <dt>{t.categories[key]}</dt>
            <dd>{money(budget[key])}</dd>
            <span className="costBar" aria-hidden="true">
              <span
                style={{
                  width: `${((Number(budget[key]) || 0) / max) * 100}%`,
                }}
              />
            </span>
          </div>
        ))}
        <div className="costRow costRow--total">
          <dt>{t.total}</dt>
          <dd>{money(total)}</dd>
        </div>
        {Number(budget.perPerson) > 0 && (
          <div className="costRow">
            <dt>{t.perPerson}</dt>
            <dd>{money(budget.perPerson)}</dd>
          </div>
        )}
      </dl>
      {budget.verdict && <p className="verdict">{budget.verdict}</p>}
      <p className="note">{t.estimate}</p>
    </section>
  );
}

function Tips({ data, t }) {
  const groups = ["transportTips", "diningTips", "travelTips"].filter(
    (key) => data[key]?.length,
  );
  if (groups.length === 0) return null;
  return (
    <section className="tips">
      <h3 className="blockTitle">{t.tips}</h3>
      <div className="tipGroups">
        {groups.map((key) => (
          <div key={key}>
            <h4>{t[key]}</h4>
            <ul>
              {data[key].map((tip, i) => (
                <li key={i}>{tip}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The plan keeps the language it was written in, even if the page's language changes later. */
function Result({ plan }) {
  const t = STRINGS[plan.lang];
  const { data, trip, research, restored } = plan;
  const { destination } = trip;
  const titleRef = useRef(null);

  // A plan restored after a refresh stays where it is; a new one is scrolled to.
  useEffect(() => {
    if (restored) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.scrollIntoView({
      behavior: calm ? "auto" : "smooth",
      block: "start",
    });
  }, [restored]);

  // The page title becomes the PDF's suggested file name.
  const print = () => {
    const title = document.title;
    document.title = data.title;
    window.print();
    document.title = title;
  };

  return (
    <article className="result" dir={t.dir} lang={plan.lang}>
      <header className="resultHead">
        <h2 className="resultTitle" ref={titleRef} tabIndex={-1}>
          {data.title}
        </h2>
        <p className="resultIntro">{data.overview}</p>
        <button
          type="button"
          className="quietButton printButton"
          onClick={print}
        >
          {t.print}
        </button>
        {research?.warning && (
          <TravelWarning
            url={research.warning.url}
            summary={data.warning}
            t={t}
          />
        )}
        <ResearchNotice mode={research?.mode} t={t} />
      </header>

      <Days days={data.days} destination={destination} t={t} />
      <PrintedDays days={data.days} destination={destination} t={t} />

      <div className="pair">
        {data.accommodation && (
          <section className="block">
            <h3 className="blockTitle">{t.stay}</h3>
            <p className="stayName">{data.accommodation.name}</p>
            {data.accommodation.pricePerNight && (
              <p className="stayPrice">
                {data.accommodation.pricePerNight} {t.perNight}
              </p>
            )}
            <p className="placeText">{data.accommodation.notes}</p>
          </section>
        )}
        {data.budget && <Costs budget={data.budget} t={t} />}
      </div>

      <Tips data={data} t={t} />
      <Sources sources={safeSources(research?.sources)} t={t} />
    </article>
  );
}

const safeSources = (sources) =>
  (sources ?? []).filter((s) => /^https?:\/\//.test(s.url));

/** Says where the places came from; shows nothing when no source had any. */
function ResearchNotice({ mode, t }) {
  if (!t.research[mode]) return null;
  return <p className={`notice notice--${mode}`}>{t.research[mode]}</p>;
}

/** Shown before the plan, because it matters more than the plan. */
function TravelWarning({ url, summary, t }) {
  return (
    <div className="warning" role="alert">
      <h3>{t.warningTitle}</h3>
      <p>{summary || t.warningText}</p>
      <a href={url} target="_blank" rel="noreferrer">
        {t.warningLink}
      </a>
    </div>
  );
}

function Sources({ sources, t }) {
  if (sources.length === 0) return null;
  return (
    <section className="sources">
      <h3>{t.sources}</h3>
      <ul>
        {sources.map((source) => (
          <li key={source.url}>
            <a href={source.url} target="_blank" rel="noreferrer" dir="auto">
              {source.title}
            </a>
          </li>
        ))}
      </ul>
      <p>{t.guideLicense}</p>
    </section>
  );
}

function logText(data) {
  switch (data.type) {
    case "phase":
      return `${data.phase}: ${data.message}`;
    case "agent_discovered":
      return `${data.agentName} agent card fetched from ${data.card?.url}`;
    case "task_sent":
      return `${data.taskId?.slice(0, 12)}… sent to ${data.agentName} agent`;
    case "task_done":
      return `${data.taskId?.slice(0, 12)}… completed by ${data.agentName} agent`;
    case "result":
      return "Itinerary received";
    default:
      return data.message ?? "";
  }
}

function App() {
  const [lang, setLang] = useState(firstLanguage);
  const [plan, setPlan] = useState(() => {
    const saved = savedPlan();
    return saved && { ...saved, restored: true };
  });
  const [form, setForm] = useState(
    () => plan?.trip ?? { destination: "", days: 3, budget: 2000, people: 2 },
  );
  const [planning, setPlanning] = useState(false);
  const [statuses, setStatuses] = useState(IDLE);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const sourceRef = useRef(null);
  const t = STRINGS[lang];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = t.dir;
    document.title = t.title;
    try {
      localStorage.setItem("lang", lang);
    } catch {
      // Not saved; the choice still holds until the page is closed.
    }
  }, [lang, t]);

  useEffect(() => () => sourceRef.current?.close(), []);

  const stop = () => {
    sourceRef.current?.close();
    sourceRef.current = null;
    setPlanning(false);
  };

  const clear = () => {
    stop();
    setPlan(null);
    setError(null);
    setEvents([]);
    setStatuses(IDLE);
  };

  const newTrip = () => {
    clear();
    savePlan(null);
  };

  const startPlanning = (event) => {
    event?.preventDefault();
    const destination = form.destination.trim();
    if (!destination || planning) return;

    const trip = { destination };
    for (const key of Object.keys(LIMITS))
      trip[key] = clamp(form[key], LIMITS[key]);
    setForm(trip);
    clear();
    setPlanning(true);

    const source = new EventSource(
      `${API_URL}?${new URLSearchParams({ ...trip, lang })}`,
    );
    sourceRef.current = source;

    source.onmessage = (message) => {
      const data = JSON.parse(message.data);
      const time = new Date().toLocaleTimeString("en-GB");
      setEvents((prev) => [
        ...prev,
        { time, type: data.type, text: logText(data) },
      ]);

      if (data.type === "task_sent") {
        setStatuses((prev) => ({ ...prev, [data.agentName]: "working" }));
      } else if (data.type === "task_done") {
        setStatuses((prev) => ({ ...prev, [data.agentName]: "completed" }));
      } else if (data.type === "result") {
        stop();
        const next = {
          data: data.itinerary,
          research: data.research,
          trip,
          lang,
        };
        setPlan(next);
        savePlan(next);
      } else if (data.type === "error") {
        stop();
        setError(data.code ?? "GENERIC");
      }
    };

    source.onerror = () => {
      stop();
      setError("CONNECTION");
    };
  };

  const field = (key) => ({
    className: "input",
    value: form[key],
    disabled: planning,
    onChange: (e) => setForm((prev) => ({ ...prev, [key]: e.target.value })),
  });

  const numberField = (key, step = 1) => (
    <label className="field">
      <span>{t[key]}</span>
      <input
        {...field(key)}
        type="number"
        inputMode="numeric"
        min={LIMITS[key][0]}
        max={LIMITS[key][1]}
        step={step}
        onBlur={() =>
          setForm((prev) => ({ ...prev, [key]: clamp(prev[key], LIMITS[key]) }))
        }
      />
    </label>
  );

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1 className="topTitle">{t.title}</h1>
          <p className="topIntro">{t.intro}</p>
        </div>
        <button
          type="button"
          className="quietButton"
          lang={lang === "ar" ? "en" : "ar"}
          onClick={() => setLang(lang === "ar" ? "en" : "ar")}
        >
          {t.switchTo}
        </button>
      </header>

      <main>
        <form className="form" onSubmit={startPlanning} noValidate>
          <label className="field field--wide">
            <span>{t.destination}</span>
            <input
              {...field("destination")}
              type="text"
              placeholder={t.destinationHint}
            />
          </label>
          {numberField("days")}
          {numberField("budget", 100)}
          {numberField("people")}
          <div className="actions">
            <button
              type="submit"
              className="mainButton"
              disabled={planning || !form.destination.trim()}
            >
              {planning ? t.planning : t.plan}
            </button>
            {(planning || plan || error) && (
              <button
                type="button"
                className="quietButton"
                onClick={planning ? clear : newTrip}
              >
                {planning ? t.cancel : t.clear}
              </button>
            )}
          </div>
        </form>

        {planning && <Progress statuses={statuses} t={t} />}

        {error && (
          <div className="error" role="alert">
            <h2>{t.errorTitle}</h2>
            <p>{t.errors[error] ?? t.errors.GENERIC}</p>
            <button
              type="button"
              className="mainButton"
              onClick={startPlanning}
            >
              {t.retry}
            </button>
          </div>
        )}

        {plan && <Result plan={plan} />}
        {events.length > 0 && <ProtocolLog events={events} t={t} />}
      </main>
    </div>
  );
}

export default App;
