-- Training history: model vs. baselines. Free-text notes are left out.
select
    model_version,
    (trained_at at time zone 'Europe/Berlin') as trained_local,
    train_rows,
    test_rows,
    mae_model,
    mae_baseline,
    mae_persistence,
    auc_model,
    precision_late,
    recall_late,
    promoted
from {{ source('ml', 'model_runs') }}
