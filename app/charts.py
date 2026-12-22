"""Altair charts. Every chart: a unit in the axis title, exact values on hover, no decoration."""
import altair as alt
import pandas as pd
from theme import ACCENT, HEAT, MUTED, WEEKDAYS


def _rates(df: pd.DataFrame, by: list[str]) -> pd.DataFrame:
    g = df.groupby(by, as_index=False)[
        ["departures", "departures_not_cancelled", "punctual_departures", "cancellations", "delay_minutes"]
    ].sum()
    g["on_time_pct"] = 100 * g["punctual_departures"] / g["departures_not_cancelled"].where(g["departures_not_cancelled"] > 0)
    g["cancel_pct"] = 100 * g["cancellations"] / g["departures"].where(g["departures"] > 0)
    g["avg_delay"] = g["delay_minutes"] / g["departures_not_cancelled"].where(g["departures_not_cancelled"] > 0)
    return g


def hour_profile(cur: pd.DataFrame, prev: pd.DataFrame, prev_label: str) -> alt.Chart:
    a = _rates(cur, ["service_hour"]).assign(period="Selected period")
    b = _rates(prev, ["service_hour"]).assign(period=prev_label)
    data = pd.concat([a, b])
    return (
        alt.Chart(data)
        .mark_line(point=alt.OverlayMarkDef(size=28), strokeWidth=2)
        .encode(
            x=alt.X("service_hour:O", title="Hour of day (Berlin)", axis=alt.Axis(labelAngle=0)),
            y=alt.Y("on_time_pct:Q", title="On time (%)", scale=alt.Scale(zero=False)),
            color=alt.Color("period:N", title=None, scale=alt.Scale(domain=["Selected period", prev_label], range=[ACCENT, MUTED]),
                            legend=alt.Legend(orient="top", direction="horizontal", title=None)),
            strokeDash=alt.StrokeDash("period:N", scale=alt.Scale(domain=["Selected period", prev_label], range=[[1, 0], [4, 3]]), legend=None),
            tooltip=[alt.Tooltip("period:N", title="Period"), alt.Tooltip("service_hour:O", title="Hour"),
                     alt.Tooltip("on_time_pct:Q", title="On time %", format=".1f"),
                     alt.Tooltip("departures:Q", title="Departures", format=",")],
        )
        .properties(height=280)
    )


def station_rank(cur: pd.DataFrame) -> alt.Chart:
    data = _rates(cur, ["station_name"]).dropna(subset=["on_time_pct"])
    base = alt.Chart(data).encode(
        y=alt.Y("station_name:N", sort=alt.EncodingSortField("on_time_pct", order="ascending"), title=None, axis=alt.Axis(labelLimit=220)),
        x=alt.X("on_time_pct:Q", title="On time (%)", scale=alt.Scale(domain=[0, 100])),
        tooltip=[alt.Tooltip("station_name:N", title="Station"),
                 alt.Tooltip("on_time_pct:Q", title="On time %", format=".1f"),
                 alt.Tooltip("avg_delay:Q", title="Avg delay (min)", format=".1f"),
                 alt.Tooltip("cancel_pct:Q", title="Cancelled %", format=".1f"),
                 alt.Tooltip("departures:Q", title="Departures", format=",")],
    )
    bars = base.mark_bar(color=ACCENT, height=14)
    labels = base.mark_text(align="left", dx=4, fontSize=11).encode(text=alt.Text("on_time_pct:Q", format=".1f"))
    return (bars + labels).properties(height=max(220, 26 * len(data)))


def daily_trend(cur: pd.DataFrame, start, end) -> alt.Chart:
    days = pd.DataFrame({"service_date": pd.date_range(start, end, freq="D").date})
    g = days.merge(_rates(cur, ["service_date"]), on="service_date", how="left")
    g["missing"] = g["departures"].isna()
    g["segment"] = g["missing"].cumsum()          # a gap day starts a new line segment
    g["service_date"] = pd.to_datetime(g["service_date"])
    have = g[~g["missing"]]
    line = (
        alt.Chart(have)
        .mark_line(color=ACCENT, strokeWidth=2, point=alt.OverlayMarkDef(size=24, color=ACCENT))
        .encode(
            x=alt.X("service_date:T", title=None, axis=alt.Axis(format="%d %b")),
            y=alt.Y("on_time_pct:Q", title="On time (%)", scale=alt.Scale(zero=False)),
            detail="segment:N",
            tooltip=[alt.Tooltip("service_date:T", title="Day", format="%a %d %b"),
                     alt.Tooltip("on_time_pct:Q", title="On time %", format=".1f"),
                     alt.Tooltip("departures:Q", title="Departures", format=",")],
        )
    )
    gaps = g[g["missing"]]
    if gaps.empty:
        return line.properties(height=240)
    shade = (
        alt.Chart(gaps.assign(end=gaps["service_date"] + pd.Timedelta(days=1)))
        .mark_rect(opacity=0.12, color=MUTED)
        .encode(x="service_date:T", x2="end:T",
                tooltip=[alt.Tooltip("service_date:T", title="No data", format="%a %d %b")])
    )
    return (shade + line).properties(height=240)


def category_bars(cur: pd.DataFrame) -> alt.Chart:
    data = _rates(cur, ["train_category"])
    data = data[data["departures"] >= 30].dropna(subset=["on_time_pct"])
    return (
        alt.Chart(data)
        .mark_bar(color=ACCENT, height=14)
        .encode(
            y=alt.Y("train_category:N", sort="-x", title=None, axis=alt.Axis(labelLimit=160)),
            x=alt.X("on_time_pct:Q", title="On time (%)", scale=alt.Scale(domain=[0, 100])),
            tooltip=[alt.Tooltip("train_category:N", title="Category"),
                     alt.Tooltip("on_time_pct:Q", title="On time %", format=".1f"),
                     alt.Tooltip("cancel_pct:Q", title="Cancelled %", format=".1f"),
                     alt.Tooltip("departures:Q", title="Departures", format=",")],
        )
        .properties(height=max(160, 26 * len(data)))
    )


def heatmap(df: pd.DataFrame) -> alt.Chart:
    g = _rates(df, ["iso_weekday", "service_hour"]).dropna(subset=["avg_delay"])
    g["weekday"] = g["iso_weekday"].map(lambda d: WEEKDAYS[int(d) - 1])
    return (
        alt.Chart(g)
        .mark_rect(stroke="white", strokeWidth=0.5)
        .encode(
            x=alt.X("service_hour:O", title="Hour of day (Berlin)", axis=alt.Axis(labelAngle=0)),
            y=alt.Y("weekday:N", sort=WEEKDAYS, title=None),
            color=alt.Color("avg_delay:Q", title="Avg delay (min)", scale=alt.Scale(range=HEAT)),
            tooltip=[alt.Tooltip("weekday:N", title="Day"), alt.Tooltip("service_hour:O", title="Hour"),
                     alt.Tooltip("avg_delay:Q", title="Avg delay (min)", format=".1f"),
                     alt.Tooltip("on_time_pct:Q", title="On time %", format=".1f"),
                     alt.Tooltip("departures:Q", title="Departures", format=",")],
        )
        .properties(height=230)
    )


def error_compare(run: pd.Series) -> alt.Chart:
    data = pd.DataFrame({
        "method": ["This model", "Keep current delay", "Historical median"],
        "mae": [run["mae_model"], run["mae_persistence"], run["mae_baseline"]],
    })
    base = alt.Chart(data).encode(
        y=alt.Y("method:N", sort=None, title=None, axis=alt.Axis(labelLimit=220, labelOverlap=False)),
        x=alt.X("mae:Q", title="Average error (minutes, lower is better)"),
        color=alt.condition(alt.datum.method == "This model", alt.value(ACCENT), alt.value(MUTED)),
        tooltip=[alt.Tooltip("method:N", title="Method"), alt.Tooltip("mae:Q", title="Avg error (min)", format=".2f")],
    )
    return (base.mark_bar(height=16) + base.mark_text(align="left", dx=4, fontSize=11, color="gray")
            .encode(text=alt.Text("mae:Q", format=".2f"))).properties(height=150)


def eval_trend(df: pd.DataFrame) -> alt.Chart:
    long = df.melt(id_vars=["service_date"], value_vars=["mae_model", "mae_persistence"], var_name="series", value_name="mae")
    long["series"] = long["series"].map({"mae_model": "Model", "mae_persistence": "Keep current delay"})
    long["service_date"] = pd.to_datetime(long["service_date"])
    return (
        alt.Chart(long.dropna())
        .mark_line(strokeWidth=2, point=alt.OverlayMarkDef(size=22))
        .encode(
            x=alt.X("service_date:T", title=None, axis=alt.Axis(format="%d %b")),
            y=alt.Y("mae:Q", title="Average error (min)"),
            color=alt.Color("series:N", title=None, scale=alt.Scale(domain=["Model", "Keep current delay"], range=[ACCENT, MUTED]),
                            legend=alt.Legend(orient="top", direction="horizontal", title=None)),
            tooltip=[alt.Tooltip("service_date:T", title="Day", format="%a %d %b"), alt.Tooltip("series:N", title="Method"),
                     alt.Tooltip("mae:Q", title="Avg error (min)", format=".2f")],
        )
        .properties(height=240)
    )


rates = _rates
