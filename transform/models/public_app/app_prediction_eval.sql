-- Daily live accuracy of logged predictions vs. the "stays as late as now" baseline.
select service_date, model_version, departures, mae_model, mae_persistence
from {{ ref('ml_prediction_eval') }}
