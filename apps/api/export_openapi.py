import json
from pathlib import Path

from finruntime.auth import Settings
from finruntime.main import create_app

if __name__ == "__main__":
    contract = create_app(Settings(_env_prefix="FINRUNTIME_CONTRACT_EXPORT_")).openapi()
    output = Path(__file__).resolve().parents[2] / "packages/contracts/openapi.json"
    output.write_text(json.dumps(contract, indent=2, sort_keys=True) + "\n", encoding="utf-8")
