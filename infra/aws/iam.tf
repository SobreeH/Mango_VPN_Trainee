data "aws_caller_identity" "current" {}

locals {
  ec2_assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# Base EC2 role: Systems Manager only, with no Setup Key read. It is attached to
# the Control-Plane and to the private verification targets, which never need
# the MANGO-Routers Setup Key.
resource "aws_iam_role" "ec2_base" {
  name               = "${var.project_name}-${var.environment}-ec2-base"
  assume_role_policy = local.ec2_assume_role_policy
}

resource "aws_iam_role_policy_attachment" "ec2_base_ssm" {
  count      = var.enable_ssm ? 1 : 0
  role       = aws_iam_role.ec2_base.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "ec2_base" {
  count = var.enable_ssm ? 1 : 0
  name  = "${var.project_name}-${var.environment}-ec2-base"
  role  = aws_iam_role.ec2_base.name
}

# Routing-Peer role: Systems Manager plus a least-privilege read of the single
# Setup Key SecureString parameter. Only the Routing Peer attaches this profile.
resource "aws_iam_role" "routing_peer" {
  count              = var.enable_routing_peer ? 1 : 0
  name               = "${var.project_name}-${var.environment}-routing-peer"
  assume_role_policy = local.ec2_assume_role_policy
}

resource "aws_iam_role_policy_attachment" "routing_peer_ssm" {
  count      = var.enable_ssm && var.enable_routing_peer ? 1 : 0
  role       = aws_iam_role.routing_peer[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "routing_peer_setup_key" {
  count = var.enable_ssm && var.enable_routing_peer && var.routing_peer_setup_key_ssm_parameter_name != "" ? 1 : 0
  name  = "${var.project_name}-${var.environment}-routing-peer-setup-key"
  role  = aws_iam_role.routing_peer[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter/${trimprefix(var.routing_peer_setup_key_ssm_parameter_name, "/")}"
    }]
  })
}

resource "aws_iam_instance_profile" "routing_peer" {
  count = var.enable_ssm && var.enable_routing_peer ? 1 : 0
  name  = "${var.project_name}-${var.environment}-routing-peer"
  role  = aws_iam_role.routing_peer[0].name
}
