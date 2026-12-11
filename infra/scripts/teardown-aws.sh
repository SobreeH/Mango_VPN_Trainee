#!/usr/bin/env bash
# MANGO VPN Phase 3 — AWS cost-guard teardown automation.
#
# Backs up PostgreSQL/NetBird state (tagged EBS snapshot or local archive), runs
# `terraform -chdir=infra/aws destroy` for the Phase 3 stack, then audits AWS for
# billable leftovers tagged with Project/ManagedBy/Environment so the demo leaves
# no tagged active billable footprint.
#
# --dry-run is CI-safe: it needs neither AWS credentials nor the terraform/aws
# binaries and never changes cloud state. Secrets are never printed.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
AWS_DIR="${INFRA_DIR}/aws"
BACKUP_SCRIPT="${SCRIPT_DIR}/backup-data.sh"
ENV_FILE="${INFRA_DIR}/.env"

DRY_RUN=0
CONFIRM_DESTROY=0
AUTO_APPROVE=0
BACKUP_DIR_OVERRIDE=""
BACKUP_MODE="aws-snapshot"
STRICT_ZERO_SNAPSHOTS=0
AUDIT_RETRIES=5
AUDIT_INTERVAL=15
REGION=""
PROJECT_NAME="mango-vpn"
ENVIRONMENT="phase3"

AUDIT_FILTERS=()
AUDIT_LEFTOVERS=0
AUDIT_ERRORS=0
SNAP_HARD_FAIL=0

load_env_defaults() {
  local env_file="$1" line key val
  [[ -f "${env_file}" ]] || return 0
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "${line}" || "${line}" == \#* || "${line}" != *=* ]] && continue
    key="${line%%=*}"; val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ && -z "${!key+x}" ]]; then
      val="${val#\"}"; val="${val%\"}"; val="${val#\'}"; val="${val%\'}"
      export "${key}=${val}"
    fi
  done < "${env_file}"
}

usage() {
  cat <<'EOF'
Usage: teardown-aws.sh [options]

Cost-guard teardown for the MANGO VPN Phase 3 AWS stack: a pre-destroy state
backup, `terraform -chdir=infra/aws destroy`, then a post-destroy audit for
billable leftovers tagged Project/ManagedBy/Environment.

Options:
  --dry-run            Plan only. Prints the exact destroy command and the
                       cost-guard plan; needs no AWS credentials and destroys
                       nothing.
  --confirm-destroy    Required to actually run `terraform destroy`.
  --backup-mode MODE   Pre-destroy backup strategy: aws-snapshot (default),
                       local, or skip.
                         aws-snapshot  Create a tagged EBS snapshot of the
                                       Control-Plane data volume and print the
                                       Snapshot ID.
                         local         Run backup-data.sh and verify the newest
                                       mango-vpn-*.tar.gz archive.
                         skip          Skip the backup entirely (warns).
  --skip-backup        Alias for --backup-mode skip (backward compatible).
  --backup-dir DIR     Override the backup output directory (MANGO_BACKUP_DIR).
  --region REGION      AWS region (default: AWS_REGION, else us-east-1).
  --project-name NAME  Project tag value (default: mango-vpn).
  --environment ENV    Environment tag value (default: phase3).
  --auto-approve       Pass -auto-approve to `terraform destroy`.
  --audit-retries N    Bounded retries for the post-destroy audit queries to
                       absorb AWS eventual consistency (default: 5).
  --audit-interval SEC Seconds between audit retries (default: 15).
  --strict-zero-snapshots
                       Hard-fail the audit if any retained EBS snapshots remain
                       (default: informational only).
  --help, -h           Show this help.

Without --dry-run or --confirm-destroy the script refuses to run any
destructive action. Tokens, passwords, and secrets are never printed.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --confirm-destroy) CONFIRM_DESTROY=1; shift ;;
    --auto-approve) AUTO_APPROVE=1; shift ;;
    --skip-backup) BACKUP_MODE="skip"; shift ;;
    --strict-zero-snapshots) STRICT_ZERO_SNAPSHOTS=1; shift ;;
    --backup-mode)
      BACKUP_MODE="${2:-}"
      case "${BACKUP_MODE}" in
        aws-snapshot|local|skip) ;;
        *) echo "ERROR: --backup-mode must be aws-snapshot, local, or skip." >&2; exit 2 ;;
      esac
      shift 2 ;;
    --backup-dir)
      BACKUP_DIR_OVERRIDE="${2:-}"
      [[ -n "${BACKUP_DIR_OVERRIDE}" ]] || { echo "ERROR: --backup-dir requires a value." >&2; exit 2; }
      shift 2 ;;
    --region)
      REGION="${2:-}"
      [[ -n "${REGION}" ]] || { echo "ERROR: --region requires a value." >&2; exit 2; }
      shift 2 ;;
    --project-name)
      PROJECT_NAME="${2:-}"
      [[ -n "${PROJECT_NAME}" ]] || { echo "ERROR: --project-name requires a value." >&2; exit 2; }
      shift 2 ;;
    --environment)
      ENVIRONMENT="${2:-}"
      [[ -n "${ENVIRONMENT}" ]] || { echo "ERROR: --environment requires a value." >&2; exit 2; }
      shift 2 ;;
    --audit-retries)
      AUDIT_RETRIES="${2:-}"
      [[ "${AUDIT_RETRIES}" =~ ^[0-9]+$ && "${AUDIT_RETRIES}" -gt 0 ]] || { echo "ERROR: --audit-retries requires a positive integer." >&2; exit 2; }
      shift 2 ;;
    --audit-interval)
      AUDIT_INTERVAL="${2:-}"
      [[ "${AUDIT_INTERVAL}" =~ ^[0-9]+$ && "${AUDIT_INTERVAL}" -gt 0 ]] || { echo "ERROR: --audit-interval requires a positive integer." >&2; exit 2; }
      shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if (( ! DRY_RUN && ! CONFIRM_DESTROY )); then
  echo "ERROR: refusing to run. Pass --dry-run to preview or --confirm-destroy to destroy." >&2
  exit 1
fi

# Load .env defaults BEFORE deriving REGION/AWS_REGION so a .env-only AWS_REGION is honored.
load_env_defaults "${ENV_FILE}"
REGION="${REGION:-${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}}"

if [[ -n "${BACKUP_DIR_OVERRIDE}" ]]; then
  export MANGO_BACKUP_DIR="${BACKUP_DIR_OVERRIDE}"
fi
BACKUP_DIR="${MANGO_BACKUP_DIR:-${INFRA_DIR}/backups}"

declare -a TF_ARGS=(-chdir="${AWS_DIR}" destroy -input=false)
TF_ARGS+=(-var="region=${REGION}" -var="project_name=${PROJECT_NAME}" -var="environment=${ENVIRONMENT}")
(( AUTO_APPROVE )) && TF_ARGS+=(-auto-approve)

resolve_control_plane_data_volume_id() {
  local vol_id
  if command -v terraform >/dev/null 2>&1; then
    vol_id="$(terraform -chdir="${AWS_DIR}" output -raw control_plane_data_volume_id 2>/dev/null || true)"
    if [[ -n "${vol_id}" && "${vol_id}" != "null" ]]; then
      printf '%s' "${vol_id}"
      return 0
    fi
  fi
  echo "==> terraform output unavailable; resolving Control-Plane data volume by AWS tag filter." >&2
  vol_id="$(aws ec2 describe-volumes --region "${REGION}" \
    --filters "Name=tag:Project,Values=${PROJECT_NAME}" \
              "Name=tag:Environment,Values=${ENVIRONMENT}" \
              "Name=tag:Backup,Values=mango-vpn-data" \
    --query 'Volumes[0].VolumeId' --output text 2>/dev/null || true)"
  if [[ -z "${vol_id}" || "${vol_id}" == "None" || "${vol_id}" == "null" ]]; then
    echo "ERROR: could not resolve the Control-Plane data volume ID; refusing to proceed without a backup." >&2
    return 1
  fi
  printf '%s' "${vol_id}"
}

run_backup_aws_snapshot() {
  if (( DRY_RUN )); then
    echo "==> Pre-destroy backup (dry run): tagged EBS snapshot of the Control-Plane data volume."
    echo "    Lookup: terraform -chdir=${AWS_DIR} output -raw control_plane_data_volume_id"
    echo "    Fallback tag filter: Project=${PROJECT_NAME}, Environment=${ENVIRONMENT}, Backup=mango-vpn-data"
    echo "    Command: aws ec2 create-snapshot --region ${REGION} --volume-id <id> --description 'MANGO VPN pre-destroy backup (${PROJECT_NAME}/${ENVIRONMENT})' --tag-specifications ResourceType=snapshot,Tags=[...]"
    return 0
  fi
  command -v aws >/dev/null 2>&1 || { echo "ERROR: aws CLI is required for --backup-mode aws-snapshot." >&2; return 1; }
  local vol_id snapshot_id state
  vol_id="$(resolve_control_plane_data_volume_id)" || return 1
  echo "==> Creating EBS snapshot of Control-Plane data volume ${vol_id} in ${REGION} ..."
  snapshot_id="$(aws ec2 create-snapshot --region "${REGION}" --volume-id "${vol_id}" \
    --description "MANGO VPN pre-destroy backup (${PROJECT_NAME}/${ENVIRONMENT})" \
    --tag-specifications "ResourceType=snapshot,Tags=[{Key=Project,Value=${PROJECT_NAME}},{Key=Environment,Value=${ENVIRONMENT}},{Key=ManagedBy,Value=terraform},{Key=Backup,Value=mango-vpn-data}]" \
    --query 'SnapshotId' --output text)" || { echo "ERROR: aws ec2 create-snapshot failed." >&2; return 1; }
  if [[ -z "${snapshot_id}" || "${snapshot_id}" == "None" ]]; then
    echo "ERROR: aws ec2 create-snapshot returned no SnapshotId." >&2
    return 1
  fi
  echo "==> Created snapshot ${snapshot_id}; waiting for completion ..."
  aws ec2 wait snapshot-completed --region "${REGION}" --snapshot-ids "${snapshot_id}" \
    || { echo "ERROR: snapshot ${snapshot_id} did not reach the 'completed' state." >&2; return 1; }
  state="$(aws ec2 describe-snapshots --region "${REGION}" --snapshot-ids "${snapshot_id}" \
    --query 'Snapshots[0].State' --output text 2>/dev/null || true)"
  if [[ "${state}" != "completed" ]]; then
    echo "ERROR: snapshot ${snapshot_id} verification failed (state=${state:-unknown})." >&2
    return 1
  fi
  echo "==> Verified EBS snapshot backup: Snapshot ID = ${snapshot_id} (state=${state})"
}

run_backup_local() {
  if (( DRY_RUN )); then
    echo "==> Pre-destroy backup (dry run): bash ${BACKUP_SCRIPT} --dry-run"
    bash "${BACKUP_SCRIPT}" --dry-run
    return 0
  fi
  echo "==> Creating pre-destroy local backup in ${BACKUP_DIR} ..."
  bash "${BACKUP_SCRIPT}" || { echo "ERROR: backup-data.sh failed; refusing to destroy without a backup." >&2; return 1; }
  local newest size
  # Newest archive without relying on GNU `find -printf` (portability across BSD/macOS/Windows Git Bash).
  # shellcheck disable=SC2012  # intentional: `ls -1t` avoids the non-portable GNU `find -printf`.
  newest="$(ls -1t "${BACKUP_DIR}"/mango-vpn-*.tar.gz 2>/dev/null | head -n 1 || true)"
  if [[ -z "${newest}" || ! -s "${newest}" ]]; then
    echo "ERROR: no non-empty mango-vpn-*.tar.gz archive found in ${BACKUP_DIR}." >&2
    echo "       Refusing to destroy without a verified backup; pass --backup-mode skip to override." >&2
    return 1
  fi
  if ! tar tzf "${newest}" >/dev/null 2>&1; then
    echo "ERROR: local backup ${newest} is not a valid gzip/tar archive." >&2
    return 1
  fi
  size="$(wc -c < "${newest}" | tr -d '[:space:]')"
  echo "==> Verified local backup: ${newest} (${size} bytes, tar/gzip integrity OK)"
}

run_backup() {
  case "${BACKUP_MODE}" in
    skip)
      echo "WARN: --backup-mode skip — no pre-destroy backup will be taken; state recovery is not guaranteed." >&2
      return 0
      ;;
    aws-snapshot) run_backup_aws_snapshot ;;
    local) run_backup_local ;;
    *)
      echo "ERROR: unknown backup mode '${BACKUP_MODE}'." >&2
      return 1
      ;;
  esac
}

run_plan_dry_run() {
  if command -v terraform >/dev/null 2>&1 && [[ -d "${AWS_DIR}/.terraform" ]]; then
    echo "==> terraform is installed and ${AWS_DIR}/.terraform exists; running 'terraform plan -destroy' (best effort)."
    local -a plan_args=(-chdir="${AWS_DIR}" plan -destroy -input=false)
    plan_args+=(-var="region=${REGION}" -var="project_name=${PROJECT_NAME}" -var="environment=${ENVIRONMENT}")
    if terraform "${plan_args[@]}"; then
      echo "==> terraform plan -destroy completed."
    else
      echo "WARN: 'terraform plan -destroy' did not complete (missing AWS credentials or provider state); continuing dry run." >&2
    fi
  else
    echo "==> DRY RUN: terraform or ${AWS_DIR}/.terraform not present; skipping live plan."
    echo "    The destroy command above is a preview only and requires no AWS credentials."
  fi
}

run_destroy() {
  if (( DRY_RUN )); then
    echo "==> DRY RUN: terraform command that would run:"
    printf '    terraform %s\n' "${TF_ARGS[*]}"
    run_plan_dry_run
    return 0
  fi
  command -v terraform >/dev/null 2>&1 || { echo "ERROR: terraform is required for --confirm-destroy." >&2; return 1; }
  echo "==> Destroying AWS stack with 'terraform -chdir=${AWS_DIR} destroy' ..."
  terraform "${TF_ARGS[@]}"
}

audit_query() {
  local subcmd="$1" extra="$2" query="$3" filter_flag="--filters"
  [[ "${subcmd}" == "describe-nat-gateways" ]] && filter_flag="--filter"
  local -a args=("${subcmd}" --region "${REGION}" "${filter_flag}" "${AUDIT_FILTERS[@]}")
  [[ -n "${extra}" ]] && args+=("${extra}")
  args+=(--query "${query}" --output text)
  aws ec2 "${args[@]}"
}

audit_count() {
  local raw="$1" num
  [[ "${raw}" == "__err__" ]] && { printf '%s' "__err__"; return 0; }
  num="$(printf '%s' "${raw}" | tr -dc '0-9')"
  num=$((10#${num:-0}))
  printf '%s' "${num}"
}

record_metric() {
  local label="$1" raw="$2" num
  if [[ "${raw}" == "__err__" ]]; then
    echo "  [ERROR]    ${label}: query failed (check AWS credentials and permissions)"
    AUDIT_ERRORS=$((AUDIT_ERRORS + 1))
    return 0
  fi
  num="$(printf '%s' "${raw}" | tr -dc '0-9')"
  num=$((10#${num:-0}))
  if (( num > 0 )); then
    echo "  [LEFTOVER] ${label}: ${num}"
    AUDIT_LEFTOVERS=$((AUDIT_LEFTOVERS + num))
  else
    echo "  [OK]       ${label}: 0"
  fi
}

run_audit() {
  command -v aws >/dev/null 2>&1 || { echo "ERROR: aws CLI is required for the cost-guard audit." >&2; return 1; }
  AUDIT_FILTERS=("Name=tag:Project,Values=${PROJECT_NAME}" "Name=tag:ManagedBy,Values=terraform")
  [[ -n "${ENVIRONMENT}" ]] && AUDIT_FILTERS+=("Name=tag:Environment,Values=${ENVIRONMENT}")
  echo "==> Post-destroy AWS cost-guard audit (region ${REGION})"
  echo "    Tag filters: ${AUDIT_FILTERS[*]}"

  local attempt inst vol eip nat c_inst c_vol c_eip c_nat
  local leftovers errors c
  for (( attempt=1; attempt<=AUDIT_RETRIES; attempt++ )); do
    inst="$(audit_query describe-instances "Name=instance-state-name,Values=pending,running,shutting-down,stopping,stopped" 'length(Reservations[].Instances[])')" || inst="__err__"
    vol="$(audit_query describe-volumes "Name=status,Values=creating,available,in-use,error" 'length(Volumes)')" || vol="__err__"
    eip="$(audit_query describe-addresses "" 'length(Addresses)')" || eip="__err__"
    nat="$(audit_query describe-nat-gateways "Name=state,Values=pending,available,deleting,failed" 'length(NatGateways)')" || nat="__err__"
    c_inst="$(audit_count "${inst}")"; c_vol="$(audit_count "${vol}")"
    c_eip="$(audit_count "${eip}")"; c_nat="$(audit_count "${nat}")"
    leftovers=0; errors=0
    for c in "${c_inst}" "${c_vol}" "${c_eip}" "${c_nat}"; do
      if [[ "${c}" == "__err__" ]]; then errors=$((errors + 1)); else leftovers=$((leftovers + c)); fi
    done
    if (( leftovers == 0 && errors == 0 )); then
      break
    fi
    if (( attempt < AUDIT_RETRIES )); then
      echo "  ... not yet clean (${leftovers} leftover(s), ${errors} error(s)); retry ${attempt}/${AUDIT_RETRIES} in ${AUDIT_INTERVAL}s ..."
      sleep "${AUDIT_INTERVAL}"
    fi
  done

  AUDIT_LEFTOVERS=0
  AUDIT_ERRORS=0
  record_metric "EC2 instances (non-terminated)" "${inst}"
  record_metric "EBS volumes (non-deleted)" "${vol}"
  record_metric "Elastic IPs (allocated)" "${eip}"
  record_metric "NAT gateways (non-deleted)" "${nat}"
  echo ""

  # Retained EBS snapshots (informational; hard-fail only with --strict-zero-snapshots).
  local snap_raw snap_count snap_gib sid ssize untagged_eip avail_vol
  snap_raw="$(aws ec2 describe-snapshots --region "${REGION}" --owner-ids self \
    --filters "Name=tag:Project,Values=${PROJECT_NAME}" "Name=tag:Environment,Values=${ENVIRONMENT}" \
    --query 'Snapshots[].[SnapshotId,VolumeSize]' --output text 2>/dev/null)" || snap_raw="__err__"
  snap_count=0; snap_gib=0
  if [[ "${snap_raw}" == "__err__" ]]; then
    echo "  [WARN] could not query retained EBS snapshots (check AWS credentials and permissions)."
  elif [[ -n "${snap_raw}" ]]; then
    while IFS=$'\t' read -r sid ssize; do
      [[ -n "${sid}" ]] || continue
      snap_count=$((snap_count + 1))
      snap_gib=$((snap_gib + $((10#${ssize:-0}))))
    done <<< "${snap_raw}"
  fi
  echo "==> Retained EBS snapshots (Project=${PROJECT_NAME}${ENVIRONMENT:+, Environment=${ENVIRONMENT}}): ${snap_count} snapshot(s), ${snap_gib} GiB total"
  if (( snap_count > 0 )); then
    echo "    Info: snapshots retain data (and cost) until deleted. Cleanup hint:"
    echo "      aws ec2 delete-snapshot --region ${REGION} --snapshot-id <snapshot-id>"
    echo "    List them: aws ec2 describe-snapshots --region ${REGION} --owner-ids self --filters Name=tag:Project,Values=${PROJECT_NAME} --query 'Snapshots[].SnapshotId' --output text"
    if (( STRICT_ZERO_SNAPSHOTS )); then
      echo "COST-GUARD FAILED: --strict-zero-snapshots set and ${snap_count} retained snapshot(s) remain."
      SNAP_HARD_FAIL=1
    fi
  fi

  # Honesty check: surface untagged/available resources the tag filters cannot see.
  # shellcheck disable=SC2016  # JMESPath backtick literals are intentional (no shell expansion).
  untagged_eip="$(aws ec2 describe-addresses --region "${REGION}" \
    --query 'length(Addresses[?length(Tags || `[]`) == `0`])' --output text 2>/dev/null)" || untagged_eip=""
  # shellcheck disable=SC2016  # JMESPath backtick literals are intentional (no shell expansion).
  avail_vol="$(aws ec2 describe-volumes --region "${REGION}" \
    --query 'length(Volumes[?State == `available`])' --output text 2>/dev/null)" || avail_vol=""
  if [[ "${untagged_eip}" =~ ^[0-9]+$ ]] && (( 10#${untagged_eip} > 0 )); then
    echo "  [NOTE] ${untagged_eip} untagged Elastic IP(s) exist in ${REGION} (not governed by the tag filters above)."
  fi
  if [[ "${avail_vol}" =~ ^[0-9]+$ ]] && (( 10#${avail_vol} > 0 )); then
    echo "  [NOTE] ${avail_vol} available (unattached) EBS volume(s) exist in ${REGION}; confirm they are not yours."
  fi
  echo ""

  if (( AUDIT_LEFTOVERS > 0 || SNAP_HARD_FAIL > 0 )); then
    echo "COST-GUARD FAILED: ${AUDIT_LEFTOVERS} tagged active leftover(s) remain (snapshot hard-fail=${SNAP_HARD_FAIL}). Remove them before leaving the demo."
    return 1
  fi
  if (( AUDIT_ERRORS > 0 )); then
    echo "COST-GUARD INCONCLUSIVE: ${AUDIT_ERRORS} query/queries failed; could not confirm \$0 leftovers."
    return 1
  fi
  echo "COST-GUARD OK: no tagged active leftovers found (Project=${PROJECT_NAME}, ManagedBy=terraform${ENVIRONMENT:+, Environment=${ENVIRONMENT}})."
  return 0
}

if (( DRY_RUN )); then
  echo "MANGO VPN AWS teardown — DRY RUN (no cloud changes)"
else
  echo "MANGO VPN AWS teardown — CONFIRMED DESTROY (region ${REGION})"
fi

run_backup

# Capture the destroy exit status so the cost-guard audit ALWAYS runs, then fail
# non-zero if either the destroy or the audit failed.
destroy_rc=0
run_destroy || destroy_rc=$?

if (( DRY_RUN )); then
  echo "==> DRY RUN: post-destroy cost-guard audit would query EC2 instances, EBS volumes, Elastic IPs, and NAT gateways with tag filters Project=${PROJECT_NAME}, ManagedBy=terraform${ENVIRONMENT:+, Environment=${ENVIRONMENT}} in ${REGION}, plus retained EBS snapshots."
  exit 0
fi

audit_rc=0
run_audit || audit_rc=$?

if (( destroy_rc != 0 || audit_rc != 0 )); then
  echo "==> Teardown finished with errors (destroy_rc=${destroy_rc}, audit_rc=${audit_rc})." >&2
  exit 1
fi
exit 0
