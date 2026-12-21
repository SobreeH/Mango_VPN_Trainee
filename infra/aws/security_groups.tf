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

# Cross-security-group ingress is modeled as standalone rules so the
# Control-Plane and Routing-Peer security groups do not form a reference cycle.
resource "aws_security_group_rule" "control_plane_routing_peer_https" {
  count                    = var.enable_routing_peer ? 1 : 0
  type                     = "ingress"
  description              = "Private Routing Peer control-plane access"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  security_group_id        = aws_security_group.control_plane.id
  source_security_group_id = aws_security_group.routing_peer[0].id
}

resource "aws_security_group_rule" "control_plane_routing_peer_stun" {
  count                    = var.enable_routing_peer ? 1 : 0
  type                     = "ingress"
  description              = "Private Routing Peer STUN access"
  from_port                = 3478
  to_port                  = 3478
  protocol                 = "udp"
  security_group_id        = aws_security_group.control_plane.id
  source_security_group_id = aws_security_group.routing_peer[0].id
}

resource "aws_security_group" "routing_peer" {
  count       = var.enable_routing_peer ? 1 : 0
  name        = "${var.project_name}-${var.environment}-routing-peer"
  description = "Private Routing Peer with no public ingress"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "Return and routed target traffic from the Web/App subnet"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.private_webapp_subnet_cidr]
  }
  ingress {
    description = "Return and routed target traffic from the Corporate subnet"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.private_corp_subnet_cidr]
  }
  ingress {
    description     = "Control-Plane access for routing and enrollment"
    from_port       = 0
    to_port         = 0
    protocol        = "-1"
    security_groups = [aws_security_group.control_plane.id]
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
  count       = var.enable_private_targets && var.enable_routing_peer ? 1 : 0
  name        = "${var.project_name}-${var.environment}-private-target"
  description = "Private verification targets reachable only through the Routing Peer"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "HTTP from the private Routing Peer"
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer[0].id]
  }
  ingress {
    description     = "HTTPS from the private Routing Peer"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer[0].id]
  }
  ingress {
    description     = "SSH from the private Routing Peer"
    from_port       = 22
    to_port         = 22
    protocol        = "tcp"
    security_groups = [aws_security_group.routing_peer[0].id]
  }
  ingress {
    description     = "ICMP from the private Routing Peer"
    from_port       = -1
    to_port         = -1
    protocol        = "icmp"
    security_groups = [aws_security_group.routing_peer[0].id]
  }
  egress {
    description = "Private target outbound traffic"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
