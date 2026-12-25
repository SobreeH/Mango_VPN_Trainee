data "aws_ami" "ubuntu_2404" {
  most_recent = true
  owners      = ["099720109477"]

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
  filter {
    name   = "architecture"
    values = ["x86_64"]
  }
  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

locals {
  ec2_base_profile     = var.enable_ssm ? aws_iam_instance_profile.ec2_base[0].name : null
  routing_peer_profile = var.enable_ssm && var.enable_routing_peer ? aws_iam_instance_profile.routing_peer[0].name : null
}

resource "aws_instance" "control_plane" {
  ami                    = data.aws_ami.ubuntu_2404.id
  instance_type          = var.control_plane_instance_type
  subnet_id              = aws_subnet.public.id
  key_name               = var.ssh_key_name
  vpc_security_group_ids = [aws_security_group.control_plane.id]
  iam_instance_profile   = local.ec2_base_profile
  user_data = templatefile("${path.module}/templates/control_plane_user_data.sh.tftpl", {
    data_device    = "/dev/xvdf"
    data_volume_id = aws_ebs_volume.control_plane_data.id
  })
  user_data_replace_on_change = true

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }

  root_block_device {
    encrypted   = true
    volume_type = "gp3"
  }

  tags = { Name = "${var.project_name}-${var.environment}-NetBird-Server" }
}

resource "aws_eip" "control_plane" {
  domain   = "vpc"
  instance = aws_instance.control_plane.id
  tags     = { Name = "${var.project_name}-${var.environment}-control-plane" }
}

resource "aws_ebs_volume" "control_plane_data" {
  availability_zone = local.availability_zone
  size              = var.control_plane_data_volume_gb
  type              = "gp3"
  encrypted         = true
  tags = {
    Name   = "${var.project_name}-${var.environment}-control-plane-data"
    Backup = local.data_backup_tag
  }
}

resource "aws_volume_attachment" "control_plane_data" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.control_plane_data.id
  instance_id = aws_instance.control_plane.id
}

resource "aws_instance" "routing_peer" {
  count                       = var.enable_routing_peer ? 1 : 0
  ami                         = data.aws_ami.ubuntu_2404.id
  instance_type               = var.routing_peer_instance_type
  subnet_id                   = aws_subnet.private_webapp.id
  associate_public_ip_address = false
  key_name                    = var.ssh_key_name
  vpc_security_group_ids      = [aws_security_group.routing_peer[0].id]
  iam_instance_profile        = local.routing_peer_profile
  source_dest_check           = false
  user_data = templatefile("${path.module}/templates/routing_peer_user_data.sh.tftpl", {
    aws_region               = var.region
    setup_key_parameter_name = var.routing_peer_setup_key_ssm_parameter_name
  })
  user_data_replace_on_change = true

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }

  root_block_device {
    encrypted   = true
    volume_type = "gp3"
  }

  tags = { Name = "${var.project_name}-${var.environment}-MANGO-Routing-Peer" }
}

resource "aws_instance" "private_webapp_target" {
  count                       = var.enable_private_targets && var.enable_routing_peer ? 1 : 0
  ami                         = data.aws_ami.ubuntu_2404.id
  instance_type               = var.target_instance_type
  subnet_id                   = aws_subnet.private_webapp.id
  associate_public_ip_address = false
  key_name                    = var.ssh_key_name
  vpc_security_group_ids      = [aws_security_group.private_target[0].id]
  iam_instance_profile        = local.ec2_base_profile
  user_data_base64            = base64gzip(templatefile("${path.module}/templates/private_target_user_data.sh.tftpl", { target_name = "MANGO-Internal-Web", site_html = file("${path.module}/../../theme/demo-sites/customer-a/index.html") }))
  user_data_replace_on_change = true

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }
  root_block_device {
    encrypted   = true
    volume_type = "gp3"
  }
  tags = { Name = "${var.project_name}-${var.environment}-Web-App-Target" }
}

resource "aws_instance" "private_corp_target" {
  count                       = var.enable_private_targets && var.enable_routing_peer ? 1 : 0
  ami                         = data.aws_ami.ubuntu_2404.id
  instance_type               = var.target_instance_type
  subnet_id                   = aws_subnet.private_corp.id
  associate_public_ip_address = false
  key_name                    = var.ssh_key_name
  vpc_security_group_ids      = [aws_security_group.private_target[0].id]
  iam_instance_profile        = local.ec2_base_profile
  user_data_base64            = base64gzip(templatefile("${path.module}/templates/private_target_user_data.sh.tftpl", { target_name = "MANGO-Corp-Network", site_html = file("${path.module}/../../theme/demo-sites/mango-hq/index.html") }))
  user_data_replace_on_change = true

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }
  root_block_device {
    encrypted   = true
    volume_type = "gp3"
  }
  tags = { Name = "${var.project_name}-${var.environment}-Corporate-Target" }
}
