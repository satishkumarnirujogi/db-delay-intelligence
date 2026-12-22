"""All database reads. The app logs in as app_reader and can only see the public_app views.
Every query is cached for 10 minutes, the same rhythm as the pipeline, so visitors never hit the
DB API and rarely hit the database."""
import os
from datetime import date, timedelta

import pandas as pd
import psycopg
import streamlit as st

TTL = 600


def _conninfo() -> dict:
    # Streamlit Community Cloud: values from the app's Secrets ([db] table). Locally: environment / .env.
    try:
        cfg = dict(st.secrets["db"])
    except (KeyError, FileNotFoundError, st.errors.StreamlitSecretNotFoundError):
        from dotenv import load_dotenv

        load_dotenv()
        cfg = {
            "host": os.getenv("APP_PG_HOST") or os.getenv("PG_HOST"),
            "port": os.getenv("APP_PG_PORT", "6543"),
            "dbname": os.getenv("APP_PG_DB") or os.getenv("PG_DB", "postgres"),
            "user": os.getenv("APP_PG_USER"),
            "password": os.getenv("APP_PG_PASSWORD"),
        }
    cfg.setdefault("sslmode", "require")
    return cfg


def _query(sql: str, params: tuple = ()) -> pd.DataFrame:
    # Transaction pooler (6543) + no prepared statements: short-lived reads, nothing held open.
    with psycopg.connect(**_conninfo(), connect_timeout=10, prepare_threshold=None) as conn:
        cur = conn.execute(sql, params)
        cols = [c.name for c in cur.description]
        return pd.DataFrame(cur.fetchall(), columns=cols)


@st.cache_data(ttl=TTL, show_spinner=False)
def stations() -> pd.DataFrame:
    return _query("select eva, station_name, lat, lon from public_app.app_stations order by station_name")


@st.cache_data(ttl=TTL, show_spinner=False)
def station_hour(start: date, end: date) -> pd.DataFrame:
    df = _query(
        """select service_date, service_hour, iso_weekday, eva, station_name, train_category,
                  departures, departures_not_cancelled, punctual_departures, cancellations,
                  avg_dep_delay_min::float as avg_dep_delay_min
           from public_app.app_station_hour
           where service_date between %s and %s""",
        (start, end),
    )
    if not df.empty:
        df["delay_minutes"] = df["avg_dep_delay_min"].fillna(0) * df["departures_not_cancelled"]
    return df


@st.cache_data(ttl=TTL, show_spinner=False)
def departures_today() -> pd.DataFrame:
    return _query(
        """select station_name, eva, train_category, train_number, line, planned_platform,
                  planned_dep_local, actual_dep_local, dep_delay_min, is_cancelled, platform_changed,
                  has_realtime, is_departed
           from public_app.app_departures_today order by planned_dep_local"""
    )


@st.cache_data(ttl=TTL, show_spinner=False)
def upcoming() -> pd.DataFrame:
    return _query(
        """select station_name, eva, train_category, train_number, line, planned_platform,
                  planned_dep_local, minutes_to_departure, current_delay_min,
                  pred_delay_min::float as pred_delay_min, p_late::float as p_late, scored_local
           from public_app.app_upcoming_predictions order by planned_dep_local"""
    )


@st.cache_data(ttl=TTL, show_spinner=False)
def model_runs() -> pd.DataFrame:
    return _query("select * from public_app.app_model_runs order by trained_local")


@st.cache_data(ttl=TTL, show_spinner=False)
def prediction_eval() -> pd.DataFrame:
    df = _query(
        """select service_date, sum(departures)::int as departures,
                  (sum(mae_model * departures) / nullif(sum(departures), 0))::float as mae_model,
                  (sum(mae_persistence * departures) / nullif(sum(departures), 0))::float as mae_persistence
           from public_app.app_prediction_eval group by 1 order by 1"""
    )
    return df


@st.cache_data(ttl=TTL, show_spinner=False)
def pipeline() -> pd.DataFrame:
    return _query("select * from public_app.app_pipeline order by started_local desc")


def berlin_today() -> date:
    return pd.Timestamp.now(tz="Europe/Berlin").date()


def period_bounds(period: str) -> tuple[date, date, date, date]:
    """(start, end, prev_start, prev_end) in Berlin service dates."""
    today = berlin_today()
    days = {"Today": 1, "Last 7 days": 7, "Last 30 days": 30}[period]
    start = today - timedelta(days=days - 1)
    return start, today, start - timedelta(days=days), start - timedelta(days=1)
