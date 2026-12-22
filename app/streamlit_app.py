"""DB Delay Analysis - public dashboard. Run: streamlit run app/streamlit_app.py"""
import html

import charts
import data
import pandas as pd
import psycopg
import streamlit as st
from theme import CSS, STATUS_COLOURS

st.set_page_config(page_title="DB Delay Analysis", page_icon=":material/train:", layout="wide",
                   initial_sidebar_state="collapsed")
st.html(CSS)

VIEWS = ["Overview", "Stations", "Next 2 hours", "Model & data", "About"]
PERIODS = ["Today", "Last 7 days", "Last 30 days"]
TIMES = {
    "All day": range(24),
    "Morning peak (6-9)": range(6, 10),
    "Daytime (10-15)": range(10, 16),
    "Evening peak (16-19)": range(16, 20),
    "Night (20-5)": [20, 21, 22, 23, 0, 1, 2, 3, 4, 5],
}

# ---------- URL state: every filter lives in the query string, so a link reopens the same view ----------
qp = st.query_params


def _init(key: str, default, valid=None):
    if key not in st.session_state:
        v = qp.get(key, default)
        st.session_state[key] = v if (valid is None or v in valid) else default


_init("view", "Overview", VIEWS)
_init("period", "Last 7 days", PERIODS)
_init("tod", "All day", list(TIMES))


def _fail(what: str, err: Exception) -> None:
    st.warning(f"Couldn't load {what} just now. The page shows the last data it could read; "
               "try again in a minute.", icon=":material/cloud_off:")
    st.caption(type(err).__name__)


def train_label(d: pd.DataFrame) -> pd.Series:
    """The name on the station display. Many lines already include the category: 'RE1', never 'RE RE1'."""
    has_category = d["line"].str.match(r"[A-Za-z]", na=False)
    full = (d["train_category"].fillna("") + " " + d["line"].fillna(d["train_number"]).fillna("")).str.strip()
    return d["line"].where(has_category, full)


# ---------- header ----------
try:
    runs = data.pipeline()
except psycopg.Error as e:  # database unreachable: say so plainly, nothing else can render
    st.title("DB Delay Analysis")
    _fail("data", e)
    st.stop()

ok_changes = runs[(runs["job"] == "changes") & (runs["status"] == "success")]
mins = int(ok_changes["minutes_ago"].min()) if not ok_changes.empty else None
healthy = mins is not None and mins <= 30
fresh = "no successful update in 48 h" if mins is None else (
    "updated just now" if mins < 2 else f"updated {mins} min ago")
dot = STATUS_COLOURS["On time"] if healthy else STATUS_COLOURS["Late"]
state = "pipeline running normally" if healthy else "pipeline delayed"
st.html(f"""
<div class="app-head">
  <div><p class="app-title">DB Delay Analysis</p>
       <div class="app-sub">Departures at 15 Deutsche Bahn stations, from live timetable data</div></div>
  <div class="fresh"><span class="dot" style="background:{dot}"></span>{fresh} &middot; {state}</div>
</div>""")

view = st.segmented_control("View", VIEWS, key="view", label_visibility="collapsed") or "Overview"

stations = data.stations()
names = stations["station_name"].tolist()

# ---------- filters: each tab shows only the ones it uses ----------
if "stations" not in st.session_state:
    st.session_state["stations"] = [n for n in qp.get_all("stations") if n in names]
_init("station", names[0], names)

sel, period, tod, pick = (st.session_state["stations"], st.session_state["period"],
                          st.session_state["tod"], st.session_state["station"])
if view == "Overview":
    c1, c2, c3 = st.columns([3, 2, 2])
    sel = c1.multiselect("Stations", names, key="stations", placeholder="All 15 stations")
    period = c2.selectbox("Period", PERIODS, key="period")
    tod = c3.selectbox("Time of day", list(TIMES), key="tod")
elif view == "Stations":
    c1, c2 = st.columns([3, 2])
    pick = c1.selectbox("Station", names, key="station")
    tod = c2.selectbox("Time of day", list(TIMES), key="tod")
elif view == "Next 2 hours":
    sel = st.multiselect("Stations", names, key="stations", placeholder="All 15 stations")

qp.from_dict({"view": view, "period": period, "tod": tod, "station": pick, **({"stations": sel} if sel else {})})
evas = set(stations.loc[stations["station_name"].isin(sel), "eva"]) if sel else set(stations["eva"])
hours = set(TIMES[tod])


def _filter(df: pd.DataFrame) -> pd.DataFrame:
    return df[df["eva"].isin(evas) & df["service_hour"].isin(hours)]


def _pct(n, d):
    return None if not d else 100 * n / d


def _kpis(cur: pd.DataFrame, prev: pd.DataFrame, prev_label: str) -> None:
    def tot(df):
        s = df[["departures", "departures_not_cancelled", "punctual_departures", "cancellations", "delay_minutes"]].sum()
        return (_pct(s.punctual_departures, s.departures_not_cancelled),
                s.delay_minutes / s.departures_not_cancelled if s.departures_not_cancelled else None,
                _pct(s.cancellations, s.departures), int(s.departures))

    a, b = tot(cur), tot(prev)

    def delta(i, unit, higher_is_good, fmt="{:+.1f}"):
        if a[i] is None or b[i] is None:
            return f"no data for {prev_label.lower()}"
        d = a[i] - b[i]
        if abs(d) < 0.05:
            return f"no change vs {prev_label.lower()}"
        cls = "good" if (d > 0) == higher_is_good else "bad"
        return f'<span class="{cls}">{fmt.format(d)}{unit}</span> vs {prev_label.lower()}'

    def val(x, fmt):
        return "&ndash;" if x is None else fmt.format(x)

    cells = [
        ("On time", val(a[0], "{:.1f}%"), delta(0, " pts", True)),
        ("Average delay", val(a[1], "{:.1f} min"), delta(1, " min", False)),
        ("Cancelled", val(a[2], "{:.1f}%"), delta(2, " pts", False)),
        ("Departures", f"{a[3]:,}", f"{b[3]:,} in {prev_label.lower()}"),
    ]
    st.html('<div class="kpis">' + "".join(
        f'<div class="kpi"><div class="kpi-label">{k}</div><div class="kpi-value">{v}</div>'
        f'<div class="kpi-delta">{d}</div></div>' for k, v, d in cells) + "</div>")
    st.html('<div class="note">On time = left less than 6 minutes after schedule; cancelled trains are '
            'counted separately. Departures that have already happened only.</div>')


def _load_period():
    start, end, pstart, pend = data.period_bounds(period)
    df = data.station_hour(pstart, end)
    cur = _filter(df[df["service_date"] >= start])
    prev = _filter(df[df["service_date"] <= pend])
    if period == "Today":   # compare with yesterday up to the same hour, not the whole of yesterday
        now_h = pd.Timestamp.now(tz="Europe/Berlin").hour
        prev = prev[prev["service_hour"] <= now_h]
        label = "Yesterday, same hours"
    else:
        label = f"Previous {period.split()[1]} days"
    return cur, prev, label, start, end


# ---------- views ----------
if view == "Overview":
    try:
        cur, prev, label, start, end = _load_period()
    except psycopg.Error as e:
        _fail("departures", e)
        st.stop()
    if cur.empty:
        st.info("No departures match these filters yet.")
        st.stop()
    _kpis(cur, prev, label)

    st.subheader("On time by hour of day", anchor=False)
    st.altair_chart(charts.hour_profile(cur, prev, label), width="stretch")

    left, right = st.columns([3, 2], gap="large")
    with left:
        st.subheader("Stations, worst first", anchor=False)
        st.altair_chart(charts.station_rank(cur), width="stretch")
    with right:
        st.subheader("By train category", anchor=False)
        st.altair_chart(charts.category_bars(cur), width="stretch")
        st.caption("Categories with fewer than 30 departures in the period are hidden.")

    if period != "Today":
        st.subheader("Day by day", anchor=False)
        st.altair_chart(charts.daily_trend(cur, start, end), width="stretch")
        st.caption("Shaded days have no data: the source API only serves live data, so missed days can't be backfilled.")

elif view == "Stations":
    eva = int(stations.loc[stations["station_name"] == pick, "eva"].iloc[0])
    try:
        start30, end30, _, _ = data.period_bounds("Last 30 days")
        month = data.station_hour(start30, end30)
        deps = data.departures_today()
    except psycopg.Error as e:
        _fail("station data", e)
        st.stop()
    month = month[month["eva"] == eva]

    st.subheader(f"When {pick} runs late", anchor=False)
    st.caption("Average departure delay by weekday and hour, last 30 days.")
    if month.empty:
        st.info("No departures recorded for this station in the last 30 days.")
    else:
        st.altair_chart(charts.heatmap(month), width="stretch")

    st.subheader("Today's departures", anchor=False)
    d = deps[(deps["eva"] == eva) & deps["planned_dep_local"].dt.hour.isin(hours)].copy()
    if not st.toggle("Show all of today", value=False):
        recent = pd.Timestamp.now(tz="Europe/Berlin").tz_localize(None) - pd.Timedelta(minutes=30)
        d = d[d["planned_dep_local"] >= recent]
    if d.empty:
        st.info("No departures for this station and time of day today.")
    else:
        d["Status"] = d.apply(lambda r: "Cancelled" if r.is_cancelled else (
            "Scheduled" if not r.is_departed else ("Late" if (r.dep_delay_min or 0) >= 6 else "On time")), axis=1)
        d["Train"] = train_label(d)
        d["Platform"] = d["planned_platform"].fillna("") + d["platform_changed"].map({True: " (changed)", False: ""}).fillna("")
        show = d[["planned_dep_local", "actual_dep_local", "Train", "Platform", "dep_delay_min", "Status"]]
        st.dataframe(
            show, hide_index=True, width="stretch", height=420,
            column_config={
                "planned_dep_local": st.column_config.TimeColumn("Planned", format="HH:mm"),
                "actual_dep_local": st.column_config.TimeColumn("Live", format="HH:mm"),
                "dep_delay_min": st.column_config.NumberColumn("Delay (min)", format="%d"),
            },
        )
        st.caption("From 30 minutes ago onward unless 'Show all of today' is on. On time = under 6 min late; "
                   "Scheduled = not departed yet. Live times come from DB's realtime feed.")

elif view == "Next 2 hours":
    try:
        up = data.upcoming()
    except psycopg.Error as e:
        _fail("predictions", e)
        st.stop()
    up = up[up["eva"].isin(evas)]
    st.subheader("Departures in the next 2 hours", anchor=False)
    if up.empty:
        st.info("No predictions for this window yet. Predictions are made every 10 minutes for trains leaving in the next 2 hours.")
    else:
        up = up.assign(p_late=(up["p_late"] * 100).round(), Train=train_label(up))
        st.dataframe(
            up[["planned_dep_local", "station_name", "Train", "planned_platform", "current_delay_min", "pred_delay_min", "p_late"]],
            hide_index=True, width="stretch", height=520,
            column_config={
                "planned_dep_local": st.column_config.TimeColumn("Planned", format="HH:mm"),
                "station_name": "Station",
                "planned_platform": "Platform",
                "current_delay_min": st.column_config.NumberColumn("Delay now (min)", format="%d"),
                "pred_delay_min": st.column_config.NumberColumn("Predicted delay (min)", format="%.1f"),
                "p_late": st.column_config.ProgressColumn("Chance of 6+ min late", min_value=0, max_value=100, format="%d%%"),
            },
        )
        scored = pd.to_datetime(up["scored_local"]).max()
        st.caption(f"Predictions made at {scored:%H:%M} (Berlin) by a LightGBM model. "
                   "They are estimates, not DB announcements.")

elif view == "Model & data":
    try:
        mr, ev = data.model_runs(), data.prediction_eval()
    except psycopg.Error as e:
        _fail("model data", e)
        st.stop()
    live = mr[mr["promoted"]].iloc[-1] if mr["promoted"].any() else None
    left, right = st.columns(2, gap="large")
    with left:
        st.subheader("How accurate are the predictions?", anchor=False)
        if live is None:
            st.info("No model has passed the promotion test yet.")
        else:
            st.altair_chart(charts.error_compare(live), width="stretch")
            gain = 100 * (1 - live["mae_model"] / live["mae_baseline"])
            st.caption(f"Model {html.escape(str(live['model_version']))}, trained {pd.Timestamp(live['trained_local']):%d %b %Y}. "
                       f"Tested on {int(live['test_rows']):,} later departures it never saw: "
                       f"{gain:.0f}% lower error than the historical median. "
                       f"AUC {live['auc_model']:.2f} for flagging trains 6+ min late.")
    with right:
        st.subheader("Live accuracy, day by day", anchor=False)
        if ev.empty:
            st.info("Not enough finished departures to score yet.")
        else:
            st.altair_chart(charts.eval_trend(ev), width="stretch")
            st.caption("Prediction made 25-65 min before departure vs. what happened. "
                       "'Keep current delay' is the simple baseline: assume the train stays as late as it is now.")

    st.subheader("Training history", anchor=False)
    st.dataframe(
        mr.sort_values("trained_local", ascending=False)[
            ["trained_local", "model_version", "train_rows", "test_rows", "mae_model", "mae_baseline", "auc_model", "promoted"]],
        hide_index=True, width="stretch",
        column_config={
            "trained_local": st.column_config.DatetimeColumn("Trained", format="DD MMM YYYY"),
            "model_version": "Version", "train_rows": st.column_config.NumberColumn("Train rows", format="localized"),
            "test_rows": st.column_config.NumberColumn("Test rows", format="localized"),
            "mae_model": st.column_config.NumberColumn("Error (min)", format="%.2f"),
            "mae_baseline": st.column_config.NumberColumn("Baseline (min)", format="%.2f"),
            "auc_model": st.column_config.NumberColumn("AUC", format="%.2f"),
            "promoted": st.column_config.CheckboxColumn("Used live"),
        },
    )

    st.subheader("Pipeline, last 48 hours", anchor=False)
    r = runs.copy()
    total, failed = len(r), int((r["status"] == "failed").sum())
    st.caption(f"{total} runs, {failed} failed. Ingestion runs every 10 minutes on GitHub Actions; "
               "a failed run is retried on the next one.")
    st.dataframe(
        r[["started_local", "job", "status", "duration_s", "rows_inserted"]].head(40),
        hide_index=True, width="stretch", height=360,
        column_config={
            "started_local": st.column_config.DatetimeColumn("Started (Berlin)", format="DD MMM HH:mm"),
            "job": "Job", "status": "Status",
            "duration_s": st.column_config.NumberColumn("Seconds", format="%d"),
            "rows_inserted": st.column_config.NumberColumn("Rows loaded", format="localized"),
        },
    )

else:  # About
    st.markdown("""
### What this shows
Departures at 15 major Deutsche Bahn stations, collected every 10 minutes from DB's public timetable API,
stored in PostgreSQL, modelled with dbt, and scored by a LightGBM model that predicts delays for the next two hours.

### Definitions
- **On time**: the train left less than 6 minutes after its scheduled time (DB's own threshold). Cancelled trains are excluded and counted separately.
- **Average delay**: mean departure delay of trains that ran. Early departures count as negative minutes.
- **Cancelled**: share of planned departures that DB marked as cancelled.
- **Hours and dates** are Berlin local time.

### Limits
- DB's API only returns current data, so days the pipeline missed can't be recovered. They are shaded in the charts.
- These are departures at 15 stations, not national punctuality statistics.
- Predictions are model estimates, not DB announcements.

### Sources
- Timetable and delay data: Deutsche Bahn Timetables API, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Weather: [Open-Meteo.com](https://open-meteo.com/), CC BY 4.0.
- Code: [github.com/satishkumarnirujogi/db-delay-intelligence](https://github.com/satishkumarnirujogi/db-delay-intelligence)

Not affiliated with Deutsche Bahn.
""")
