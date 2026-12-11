data "aws_caller_identity" "current" {}

resource "aws_iam_role" "ec2" {
  name = "${var.project_name}-${var.environment}-ec2"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  count      = var.enable_ssm ? 1 : 0
  role       = aws_iam_role.ec2.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "routing_peer_setup_key" {
  count = var.enable_ssm && var.routing_peer_setup_key_ssm_parameter_name != "" ? 1 : 0
  name  = "${var.project_name}-${var.environment}-routing-peer-setup-key"
  role  = aws_iam_role.ec2.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["ssm:GetParameter"]
      Resource = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter/${trimprefix(var.routing_peer_setup_key_ssm_parameter_name, "/")}"
    }]
  })
}

resource "aws_iam_instance_profile" "ec2" {
  count = var.enable_ssm ? 1 : 0
  name  = "${var.project_name}-${var.environment}-ec2"
  role  = aws_iam_role.ec2.name
}
