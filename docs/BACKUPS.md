# Backups and restores

The `backup` compose service (`scripts/backup-loop.sh`) dumps Postgres every
night into the `postgres-backups` volume. Optionally it also pushes each dump
to S3-compatible storage, encrypted on the server before upload.

## What counts as a good backup

A dump is kept only when all of these hold:

1. `pg_dump` exits 0. The script runs with `pipefail`, so a failed `pg_dump` is
   no longer hidden behind `gzip`'s success.
2. The gzip stream is intact (`gzip -t`).
3. The SQL ends with pg_dump's own `PostgreSQL database dump complete` comment,
   so a dump that was cut short is rejected.

The dump is written as `.partial-refx-*.sql.gz` and renamed to
`refx-YYYYMMDD-HHMMSS.sql.gz` only after it passes. A failed run logs
`backup: pg_dump FAILED or the dump is incomplete` and retries after an hour
(`BACKUP_RETRY_SECONDS`) instead of waiting until the next night.

Old dumps, local (`BACKUP_RETENTION_DAYS`, default 14) and offsite
(`BACKUP_S3_RETENTION_DAYS`, default 30), are pruned **only after a good dump**.
A long database outage or a wrong password therefore can't age out the last
good backups.

Check it's working:

```bash
C="docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile apps"
$C logs --tail 20 backup          # expect a "wrote refx-..." line per day, no FAILED
$C exec backup ls -lh /backups
bash scripts/verify-backup.sh     # restore drill into a throwaway container
```

## Offsite copies (optional)

Offsite settings go in **`.env.backup`** next to `.env`. Only the backup
container reads that file, so the bucket key never reaches the bot or the
dashboard, which both receive all of `.env`.

```bash
# .env.backup  (chmod 600; never commit it)
BACKUP_S3_BUCKET=refx-bot-backups
BACKUP_S3_ENDPOINT=https://<accountid>.r2.cloudflarestorage.com
BACKUP_S3_PROVIDER=Cloudflare          # or AWS, B2, Minio, Other
BACKUP_S3_REGION=
BACKUP_S3_ACCESS_KEY_ID=...
BACKUP_S3_SECRET_ACCESS_KEY=...
BACKUP_S3_PREFIX=refx-bot              # use hopps-bot on the Hopps instance
BACKUP_S3_RETENTION_DAYS=30            # 0 = never delete; let a bucket rule expire old dumps
BACKUP_AGE_RECIPIENTS=age1...          # encrypt before upload (recommended, see below)
```

Then apply it with `$C up -d backup`. The log shows
`offsite push enabled -> bucket/prefix (age-encrypted, 30-day retention)`.

**Older setups** that put `BACKUP_S3_*` in `.env` keep working. The backup log
then warns `BACKUP_S3_* is set in the shared .env`. To fix it, move those lines
from `.env` into `.env.backup`, then run `$C up -d bot web backup`.

### Encrypting offsite copies with age

1. On your own PC (not the VPS), create a key pair:
   `age-keygen -o age-key.txt`. It prints the public key (`age1...`).
2. Put the public key in `BACKUP_AGE_RECIPIENTS`. Several keys can be given,
   separated by commas, for example yours plus an offline recovery key.
   `ssh-ed25519 AAAA...` public keys also work.
3. Keep `age-key.txt` (the private key) off the VPS, in your password manager
   plus one offline copy. **Without it the offsite copies cannot be read.**

Offsite objects are then named `refx-...sql.gz.age`. When encryption is
requested but `age` can't be installed or a key is invalid, the script turns
the offsite push off and logs it. It never uploads plaintext in that case.
Local dumps stay unencrypted: they sit next to the live database, and keeping
them plain keeps the restore simple.

### A key that can't delete your backups

Ideally the bucket key can only **write**, so someone who steals it can neither
read nor delete the backups:

- Give the key PutObject only, on that bucket or prefix.
- Set `BACKUP_S3_RETENTION_DAYS=0` and add a bucket lifecycle rule that expires
  `refx-` objects after 30 days. Turn on versioning or object lock where the
  provider has it.
- Add these to `.env.backup`, so rclone doesn't try to list, check or re-read
  objects with that key:
  ```bash
  RCLONE_S3_NO_CHECK_BUCKET=true
  RCLONE_S3_NO_HEAD=true
  RCLONE_NO_CHECK_DEST=true
  ```

## Restoring

```bash
C="docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile apps"
$C exec backup ls -lh /backups
$C cp backup:/backups/refx-YYYYMMDD-HHMMSS.sql.gz .
$C stop bot web
bash scripts/restore-db.sh refx-YYYYMMDD-HHMMSS.sql.gz
$C start bot web
```

`scripts/restore-db.sh` refuses the file before touching anything if it is not
an intact gzip or lacks the `dump complete` trailer. Next it runs
`scripts/verify-backup.sh` on the file, a full replay into a throwaway
container; set `SKIP_VERIFY=1` to skip that. Only then does it ask you to type
the database name.

The drop, the replay and a final check (`Guild` and `_prisma_migrations`
exist, and at least 10 tables) all run in **one transaction** with
`ON_ERROR_STOP`. Any error rolls the whole thing back, and the database is left
exactly as it was. The script reads `POSTGRES_USER` / `POSTGRES_DB` from the
shell or `.env`, the same way compose does.

If the replay stops at `\restrict` (`invalid command \restrict`), the dump comes
from a newer pg_dump than the `psql` in the running postgres container. Pull
the current image first with `$C pull postgres && $C up -d postgres`. A
minor-version update within 16.x keeps the data volume as it is.

### From an offsite copy

```bash
rclone copy ":s3:<bucket>/refx-bot/refx-YYYYMMDD-HHMMSS.sql.gz.age" .   # with your own creds
age -d -i age-key.txt -o refx-YYYYMMDD-HHMMSS.sql.gz refx-YYYYMMDD-HHMMSS.sql.gz.age
```

Decrypt on your PC, copy the `.sql.gz` to the server, and restore as above.
`restore-db.sh` refuses `.age` files and prints this decrypt command.

## Testing the scripts

`bash scripts/test-scripts.sh` checks the backup loop, the restore pre-checks,
the secret-writing scripts and the Redis entrypoint offline, with stand-in
binaries in place of pg_dump, rclone, age and docker.
