resource "aws_security_group" "control_plane" {
  name        = "${var.project_name}-${var.environment}-control-plane"
  description = "Public HTTPS and NetBird STUN access for the Control-Plane EC2"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "ACME HTTP-01 and HTTPS redirect"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "Nginx HTTPS and NetBird gRPC/Relay"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "NetBird STUN"
    from_port   = 3478
    to_port     = 3478
    protocol    = "udp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description     = "Private Routing Peer control-plane access"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer.id]
  }
  ingress {
    description     = "Private Routing Peer STUN access"
    from_port       = 3478
    to_port         = 3478
    protocol        = "udp"
    security_groups = [aws_security_group.routing_peer.id]
  }
  dynamic "ingress" {
    for_each = length(var.admin_ssh_cidr_blocks) > 0 ? [1] : []
    content {
      description = "Restricted administrator SSH"
      from_port   = 22
      to_port     = 22
      protocol    = "tcp"
      cidr_blocks = var.admin_ssh_cidr_blocks
    }
  }
  egress {
    description = "All outbound traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "routing_peer" {
  name        = "${var.project_name}-${var.environment}-routing-peer"
  description = "Private Routing Peer with no public ingress"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "Private VPC traffic for routed resources"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr]
  }
  egress {
    description = "Outbound enrollment and package traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "private_target" {
  name        = "${var.project_name}-${var.environment}-private-target"
  description = "Private verification targets reachable only through the Routing Peer"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "HTTP from the private Routing Peer"
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer.id]
  }
  ingress {
    description     = "HTTPS from the private Routing Peer"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer.id]
  }
  ingress {
    description     = "SSH from the private Routing Peer"
    from_port       = 22
    to_port         = 22
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer.id]
  }
  ingress {
    description     = "ICMP from the private Routing Peer"
    from_port       = -1
    to_port         = -1
    protocol        = "icmp"
    security_groups = [aws_security_group.routing_peer.id]
  }
  egress {
    description = "Private target outbound traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
