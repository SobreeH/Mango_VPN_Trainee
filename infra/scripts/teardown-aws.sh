#!/usr/bin/env bash
# MANGO VPN Phase 3 — AWS cost-guard teardown automation.
#
# Backs up PostgreSQL/NetBird state, runs `terraform -chdir=infra/aws destroy`
# for the Phase 3 stack, then audits AWS for billable leftovers tagged with
# Project/ManagedBy/Environment so the demo leaves a $0 footprint.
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
SKIP_BACKUP=0
AUTO_APPROVE=0
BACKUP_DIR_OVERRIDE=""
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
PROJECT_NAME="mango-vpn"
ENVIRONMENT="phase3"

AUDIT_FILTERS=()
AUDIT_LEFTOVERS=0
AUDIT_ERRORS=0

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

Cost-guard teardown for the MANGO VPN Phase 3 AWS stack: optional pre-destroy
state backup, `terraform -chdir=infra/aws destroy`, then a post-destroy audit
for billable leftovers tagged Project/ManagedBy/Environment.

Options:
  --dry-run            Plan only. Prints the exact destroy command and the
                       cost-guard plan; needs no AWS credentials and destroys
                       nothing.
  --confirm-destroy    Required to actually run `terraform destroy`.
  --skip-backup        Skip the pre-destroy backup-data.sh run.
  --backup-dir DIR     Override the backup output directory (MANGO_BACKUP_DIR).
  --region REGION      AWS region (default: AWS_REGION, else us-east-1).
  --project-name NAME  Project tag value (default: mango-vpn).
  --environment ENV    Environment tag value (default: phase3).
  --auto-approve       Pass -auto-approve to `terraform destroy`.
  --help, -h           Show this help.

Without --dry-run or --confirm-destroy the script refuses to run any
destructive action. Tokens, passwords, and secrets are never printed.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --confirm-destroy) CONFIRM_DESTROY=1; shift ;;
    --skip-backup) SKIP_BACKUP=1; shift ;;
    --auto-approve) AUTO_APPROVE=1; shift ;;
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
    --help|-h) usage; exit 0 ;;
    *) echo "ERROR: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if (( ! DRY_RUN && ! CONFIRM_DESTROY )); then
  echo "ERROR: refusing to run. Pass --dry-run to preview or --confirm-destroy to destroy." >&2
  exit 1
fi

load_env_defaults "${ENV_FILE}"
if [[ -n "${BACKUP_DIR_OVERRIDE}" ]]; then
  export MANGO_BACKUP_DIR="${BACKUP_DIR_OVERRIDE}"
fi
BACKUP_DIR="${MANGO_BACKUP_DIR:-${INFRA_DIR}/backups}"

declare -a TF_ARGS=(-chdir="${AWS_DIR}" destroy -input=false)
TF_ARGS+=(-var="region=${REGION}" -var="project_name=${PROJECT_NAME}" -var="environment=${ENVIRONMENT}")
(( AUTO_APPROVE )) && TF_ARGS+=(-auto-approve)

run_backup() {
  if (( SKIP_BACKUP )); then
    echo "==> Skipping pre-destroy backup (--skip-backup)."
    return 0
  fi
  if (( DRY_RUN )); then
    echo "==> Pre-destroy backup (dry run): bash ${BACKUP_SCRIPT} --dry-run"
    bash "${BACKUP_SCRIPT}" --dry-run
    return 0
  fi
  echo "==> Creating pre-destroy backup in ${BACKUP_DIR} ..."
  local marker newest size
  marker="$(mktemp)"
  bash "${BACKUP_SCRIPT}"
  newest="$(find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'mango-vpn-*.tar.gz' -newer "${marker}" -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -n 1 | cut -d' ' -f2-)"
  rm -f "${marker}"
  if [[ -z "${newest}" || ! -s "${newest}" ]]; then
    echo "ERROR: no fresh non-empty mango-vpn-*.tar.gz archive found in ${BACKUP_DIR}." >&2
    echo "       Refusing to destroy without a verified backup; pass --skip-backup to override." >&2
    return 1
  fi
  size="$(wc -c < "${newest}" | tr -d '[:space:]')"
  echo "==> Verified fresh non-empty backup: ${newest} (${size} bytes)"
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
  command -v terraform >/dev/null 2>&1 || { echo "ERROR: terraform is required for --confirm-destroy." >&2; exit 1; }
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

record_metric() {
  local label="$1" raw="$2" num
  if [[ "${raw}" == "__err__" ]]; then
    echo "  [ERROR]    ${label}: query failed (check AWS credentials and permissions)"
    AUDIT_ERRORS=$((AUDIT_ERRORS + 1))
    return 0
  fi
  num="$(printf '%s' "${raw}" | tr -dc '0-9')"
  [[ -n "${num}" ]] || num=0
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
  local inst vol eip nat
  inst="$(audit_query describe-instances "Name=instance-state-name,Values=pending,running,shutting-down,stopping,stopped" 'length(Reservations[].Instances[])')" || inst="__err__"
  vol="$(audit_query describe-volumes "Name=status,Values=creating,available,in-use,error" 'length(Volumes)')" || vol="__err__"
  eip="$(audit_query describe-addresses "" 'length(Addresses)')" || eip="__err__"
  nat="$(audit_query describe-nat-gateways "Name=state,Values=pending,available,deleting,failed" 'length(NatGateways)')" || nat="__err__"
  record_metric "EC2 instances (non-terminated)" "${inst}"
  record_metric "EBS volumes (non-deleted)" "${vol}"
  record_metric "Elastic IPs (allocated)" "${eip}"
  record_metric "NAT gateways (non-deleted)" "${nat}"
  echo ""
  if (( AUDIT_LEFTOVERS > 0 )); then
    echo "COST-GUARD FAILED: ${AUDIT_LEFTOVERS} billable leftover(s) remain. Remove them before leaving the demo."
    return 1
  fi
  if (( AUDIT_ERRORS > 0 )); then
    echo "COST-GUARD INCONCLUSIVE: ${AUDIT_ERRORS} query/queries failed; could not confirm \$0 leftovers."
    return 1
  fi
  echo "COST-GUARD OK: \$0 billable leftovers tagged Project=${PROJECT_NAME}, ManagedBy=terraform${ENVIRONMENT:+, Environment=${ENVIRONMENT}}."
  return 0
}

if (( DRY_RUN )); then
  echo "MANGO VPN AWS teardown — DRY RUN (no cloud changes)"
else
  echo "MANGO VPN AWS teardown — CONFIRMED DESTROY (region ${REGION})"
fi

run_backup
run_destroy

if (( DRY_RUN )); then
  echo "==> DRY RUN: post-destroy cost-guard audit would query EC2 instances, EBS volumes, Elastic IPs, and NAT gateways with tag filters Project=${PROJECT_NAME}, ManagedBy=terraform${ENVIRONMENT:+, Environment=${ENVIRONMENT}} in ${REGION}."
  exit 0
fi

run_audit
