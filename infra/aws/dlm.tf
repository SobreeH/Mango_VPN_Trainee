# ADR-0005 scheduled EBS snapshots for the persistent Control-Plane data
# volume. Snapshots copy the source volume tags so the cost-guard audit in
# infra/scripts/teardown-aws.sh can still find them by Project/ManagedBy/
# Environment and by the dedicated Backup tag.

locals {
  data_backup_tag = "${var.project_name}-data"
}

resource "aws_iam_role" "dlm" {
  count = var.enable_ebs_snapshots ? 1 : 0
  name  = "${var.project_name}-${var.environment}-dlm"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "dlm.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "dlm" {
  count = var.enable_ebs_snapshots ? 1 : 0
  name  = "${var.project_name}-${var.environment}-dlm"
  role  = aws_iam_role.dlm[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "ec2:CreateSnapshot",
        "ec2:CreateSnapshots",
        "ec2:DeleteSnapshot",
        "ec2:DescribeSnapshots",
        "ec2:DescribeVolumes",
        "ec2:DescribeInstances",
        "ec2:DescribeTags",
        "ec2:CreateTags"
      ]
      Resource = "*"
    }]
  })
}

resource "aws_dlm_lifecycle_policy" "control_plane_data" {
  count              = var.enable_ebs_snapshots ? 1 : 0
  description        = "MANGO VPN scheduled EBS snapshots for the Control-Plane data volume"
  state              = "ENABLED"
  execution_role_arn = aws_iam_role.dlm[0].arn

  policy_details {
    policy_type    = "EBS_SNAPSHOT_MANAGEMENT"
    resource_types = ["VOLUME"]

    target_tags = {
      Backup = local.data_backup_tag
    }

    schedule {
      name = "${var.project_name}-${var.environment}-control-plane-data-daily"

      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["03:00"]
      }

      retain_rule {
        count = var.ebs_snapshot_retention_days
      }

      copy_tags = true

      tags_to_add = {
        SnapshotPolicy = local.data_backup_tag
      }
    }
  }
}
