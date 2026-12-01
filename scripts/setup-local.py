"""Create only named PT Market resources; refuse to overwrite an existing setup."""
import os
import pathlib
import secrets
import subprocess

root = pathlib.Path(__file__).resolve().parents[1]
env_file = root / ".env.local"
if env_file.exists():
    raise SystemExit(".env.local already exists; refusing to overwrite credentials.")

def sql(statement):
    return subprocess.check_output(["psql", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", statement], text=True).strip()

if sql("SELECT 1 FROM pg_database WHERE datname='pt_market_dev'") or sql("SELECT 1 FROM pg_roles WHERE rolname='pt_market_app'"):
    raise SystemExit("PT Market database/role already exists; inspect manually instead of overwriting.")

password = secrets.token_hex(32)
sql("CREATE ROLE pt_market_app LOGIN PASSWORD '" + password + "' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS")
sql("CREATE DATABASE pt_market_dev")
subprocess.run(["psql", "-d", "pt_market_dev", "-v", "ON_ERROR_STOP=1", "-c",
    "REVOKE CREATE ON SCHEMA public FROM PUBLIC; REVOKE ALL ON DATABASE pt_market_dev FROM PUBLIC; GRANT CONNECT ON DATABASE pt_market_dev TO pt_market_app;"], check=True)
owner = sql("SELECT current_user")
content = "\n".join([
    f"DATABASE_URL=postgresql://pt_market_app:{password}@127.0.0.1:5432/pt_market_dev",
    f"MIGRATION_DATABASE_URL=postgresql://{owner}@127.0.0.1:5432/pt_market_dev",
    "APP_ENV=development", "AUTH_MODE=local", "LOCAL_AUTH_TOKENS={}",
    "FILE_STORAGE_PATH=.local/uploads", "NEXT_TELEMETRY_DISABLED=1", "PORT=3001", "",
])
fd = os.open(env_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w") as file:
    file.write(content)
print("Created isolated pt_market_dev database, restricted role, and private .env.local.")
