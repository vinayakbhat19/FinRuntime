"""Provision a synthetic workspace for three existing identities from the configured issuer."""

import argparse
import json
import os
from uuid import uuid4

from sqlalchemy import create_engine

from finruntime.auth import Settings
from finruntime.db import query
from finruntime.financial import seed_synthetic


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for role in ("owner", "operator", "reviewer"):
        parser.add_argument(f"--{role}-subject", required=True)
    parser.add_argument(
        "--connector-client-id", help="OAuth client ID for an optional operator grant"
    )
    parser.add_argument("--with-financial-data", action="store_true")
    args = parser.parse_args()
    settings = Settings()
    if not settings.auth_configured:
        parser.error("Configure the issuer and web access-token settings first")
    if args.connector_client_id == settings.web_client_id:
        parser.error("The connector must have its own OAuth client")
    subjects = {
        "owner": args.owner_subject,
        "operator": args.operator_subject,
        "reviewer": args.reviewer_subject,
    }
    if len(set(subjects.values())) != 3 or not all(subjects.values()):
        parser.error("Supply three distinct, nonempty issuer subjects")

    engine = create_engine(os.environ["FINRUNTIME_MIGRATION_DATABASE_URL"], hide_parameters=True)
    organization_id, workspace_id = uuid4(), uuid4()
    result = {"workspace_id": str(workspace_id)}
    with engine.begin() as db:
        query(db, "SELECT set_config('finruntime.workspace_id', :id, true)", id=str(workspace_id))
        query(db, "INSERT INTO organizations VALUES (:id, 'Synthetic Demo')", id=organization_id)
        query(
            db,
            """
            INSERT INTO workspaces (id, organization_id, name, currency, timezone)
            VALUES (:id, :org, 'Synthetic Demo', 'INR', 'Asia/Kolkata')
        """,
            id=workspace_id,
            org=organization_id,
        )
        if args.with_financial_data:
            seed_synthetic(db, workspace_id)
        for role, subject in subjects.items():
            query(
                db,
                """
                INSERT INTO users (id, idp_issuer, idp_subject)
                VALUES (:id, :issuer, :subject) ON CONFLICT (idp_issuer, idp_subject) DO NOTHING
            """,
                id=uuid4(),
                issuer=settings.issuer,
                subject=subject,
            )
            user_id = query(
                db,
                """
                SELECT id FROM users WHERE idp_issuer = :issuer AND idp_subject = :subject AND active
            """,
                issuer=settings.issuer,
                subject=subject,
            ).scalar_one()
            query(
                db,
                """
                INSERT INTO memberships (workspace_id, user_id, role_key) VALUES (:ws, :id, :role)
            """,
                ws=workspace_id,
                id=user_id,
                role=role,
            )
            if role == "operator" and args.connector_client_id:
                connection_id = uuid4()
                query(
                    db,
                    """
                    INSERT INTO connections
                        (id, workspace_id, user_id, client_label, oauth_client_id, scopes, expires_at)
                    VALUES (:id, :ws, :user_id, 'Demo connector', :client, :scopes,
                        now() + interval '1 day')
                """,
                    id=connection_id,
                    ws=workspace_id,
                    user_id=user_id,
                    client=args.connector_client_id,
                    scopes=[
                        "capabilities:read",
                        "analytics:read",
                        "forecast:propose",
                        "proposal:read",
                    ],
                )
                result["connection_id"] = str(connection_id)
    engine.dispose()
    print(json.dumps(result))


if __name__ == "__main__":
    main()
