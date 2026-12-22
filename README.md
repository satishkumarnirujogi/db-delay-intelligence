# DB Delay Intelligence

How punctual are Deutsche Bahn departures, and can the next delay be predicted?
A live pipeline collects departures at 15 major German stations every 10 minutes, models them in
PostgreSQL with dbt, predicts delays with LightGBM, and publishes the results on a public dashboard.

**Website:** https://zugpuls.vercel.app (is my train late? Live map, delay risk, best times to travel)

[![pipeline](https://github.com/satishkumarnirujogi/db-delay-intelligence/actions/workflows/pipeline.yml/badge.svg)](https://github.com/satishkumarnirujogi/db-delay-intelligence/actions/workflows/pipeline.yml)
[![ci](https://github.com/satishkumarnirujogi/db-delay-intelligence/actions/workflows/ci.yml/badge.svg)](https://github.com/satishkumarnirujogi/db-delay-intelligence/actions/workflows/ci.yml)

## How it works

```
DB Timetables API ─┐                        ┌─ dbt: staging → intermediate → marts ─┬─ Power BI
Open-Meteo ────────┴─ GitHub Actions (10 min) ─ Supabase Postgres ─────────────────┼─ LightGBM scoring (ml)
                                                                                   ├─ public_app views → Streamlit dashboard
                                                                                   └─ JSON files → Zugpuls website (Vercel)
```

| Part | What it does | Where |
|---|---|---|
| Ingestion | Pulls planned and live departures plus hourly weather; idempotent loads, raw files archived to Parquet | `ingestion/`, `.github/workflows/pipeline.yml` |
| Warehouse | dbt models with contracts, unit tests and freshness checks; incremental fact table | `transform/` |
| Model | LightGBM regressor + classifier on point-in-time features; retrained weekly, promoted only if it beats the baseline | `ml/`, `.github/workflows/train.yml` |
| Website | Static map-first site in English and German; reads JSON files the pipeline writes to a public bucket, so it needs no database access | `web/`, `webexport/` |
| Dashboard | Streamlit app reading read-only views through a login that can see nothing else | `app/`, `transform/models/public_app/` |

Runs entirely on free tiers (GitHub Actions, Supabase, Vercel, Streamlit Community Cloud).

## Run it locally

```bash
python -m venv .venv            # Python 3.11
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env          # fill in values
```

Website only (writes sample data from your database, then open http://localhost:8620):

```bash
python -m webexport.export live --out web/data
python -m webexport.export daily --out web/data
python -m http.server 8620 --directory web
```

Dashboard only:

```bash
pip install -r app/requirements.txt
streamlit run app/streamlit_app.py
```

The dashboard reads `APP_PG_*` from `.env` locally, or a `[db]` table in Streamlit secrets when hosted
(see `.streamlit/secrets.toml.example`). It needs the `app_reader` login from `sql/060_app_reader.sql`.

## Data and limits

- Departures at 15 stations, not national punctuality statistics. "On time" = under 6 minutes late (DB's threshold).
- DB's API only serves current data, so days the pipeline missed can't be backfilled; the dashboard shades them.
- Predictions are model estimates, not DB announcements.

## Licence and attribution

Code: [MIT](LICENSE). Timetable data: Deutsche Bahn Timetables API, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Map: [OpenFreeMap](https://openfreemap.org/), © OpenMapTiles, data from OpenStreetMap. `web/rails.json` is derived from
[OpenStreetMap](https://www.openstreetmap.org/copyright) tracks and [Trainline](https://github.com/trainline-eu/stations) station positions, available under the ODbL.
Live long-distance delays: [gtfs.de](https://gtfs.de/en/realtime/) and DELFI e.V., CC BY-SA 4.0; `plan.json` and `track.json` are derived from it under the same licence.
Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Not affiliated with Deutsche Bahn.
