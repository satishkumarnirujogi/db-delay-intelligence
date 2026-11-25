"""One Open-Meteo call for all stations (free, no key). Credit: Weather data by Open-Meteo.com"""
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

HOURLY = "temperature_2m,precipitation,snowfall,wind_gusts_10m"

# GitHub runners share IPs, so the free API often answers 429 or stalls; retry ~10 s, 20 s, 40 s apart.
_session = requests.Session()
_session.mount("https://", HTTPAdapter(max_retries=Retry(
    total=3, backoff_factor=5, status_forcelist=(429, 500, 502, 503, 504),
    allowed_methods=("GET",), respect_retry_after_header=False)))


def fetch(stations: list[dict]) -> bytes:
    """Last 6 h (refreshes earlier forecasts with observations) + next 3 h (for scoring)."""
    resp = _session.get(
        "https://api.open-meteo.com/v1/forecast",
        params={
            "latitude": ",".join(str(s["lat"]) for s in stations),
            "longitude": ",".join(str(s["lon"]) for s in stations),
            "hourly": HOURLY,
            "past_hours": 6,
            "forecast_hours": 3,
            "timezone": "UTC",
            "wind_speed_unit": "kmh",
        },
        timeout=30,
    )
    resp.raise_for_status()
    return resp.content
