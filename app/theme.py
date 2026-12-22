"""Colours, labels and the small amount of CSS the app uses. One accent; status colours always come with a word."""

ACCENT = "#0E7C7B"
MUTED = "#8A8F98"          # previous period, secondary lines
ON_TIME = "#3B8B6E"
LATE = "#C98A2B"
CANCELLED = "#B8453D"
HEAT = ["#EAF4F3", "#9CCFC9", "#3E9C95", "#0E6463", "#0A3F3F"]  # single hue, light -> dark

STATUS_COLOURS = {"On time": ON_TIME, "Late": LATE, "Cancelled": CANCELLED, "Scheduled": MUTED}

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

# Borders and muted text use currentColor with opacity, so the same CSS works in light and dark.
CSS = """
<style>
  [data-testid="stDecoration"], [data-testid="stStatusWidget"], footer {display: none;}
  .block-container {max-width: 1200px; padding-top: 1.6rem;}
  .num, .kpi-value {font-variant-numeric: tabular-nums;}
  .app-head {display: flex; justify-content: space-between; align-items: baseline; gap: 1rem;
             flex-wrap: wrap; border-bottom: 1px solid rgba(128,128,128,.25); padding-bottom: .6rem;}
  .app-title {font-size: 1.35rem; font-weight: 650; letter-spacing: -.01em; margin: 0;}
  .app-sub {font-size: .85rem; opacity: .65;}
  .fresh {font-size: .85rem; opacity: .8; white-space: nowrap;}
  .dot {display: inline-block; width: .55rem; height: .55rem; border-radius: 50%; margin-right: .35rem;}
  .kpis {display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 1rem 0 .4rem;
         border-top: 1px solid rgba(128,128,128,.25); border-bottom: 1px solid rgba(128,128,128,.25);}
  .kpi {padding: .8rem 1rem .8rem 0;}
  .kpi + .kpi {padding-left: 1rem; border-left: 1px solid rgba(128,128,128,.25);}
  .kpi-label {font-size: .8rem; opacity: .7;}
  .kpi-value {font-size: 1.7rem; font-weight: 650; line-height: 1.2;}
  .kpi-delta {font-size: .8rem; opacity: .75;}
  .good {color: #3B8B6E;} .bad {color: #B8453D;}
  .note {font-size: .8rem; opacity: .65; margin-top: -.3rem;}
  @media (max-width: 640px) {
    .kpis {grid-template-columns: repeat(2, minmax(0, 1fr));}
    .kpi:nth-child(3) {border-left: none; padding-left: 0;}
    .kpi:nth-child(n+3) {border-top: 1px solid rgba(128,128,128,.25);}
  }
</style>
"""
