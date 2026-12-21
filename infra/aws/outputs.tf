output "vpc_id" {
  description = "MANGO VPN VPC ID."
  value       = aws_vpc.main.id
}

output "public_subnet_id" {
  description = "Public Control-Plane subnet ID."
  value       = aws_subnet.public.id
}

output "public_subnet_cidr" {
  description = "Public subnet CIDR."
  value       = aws_subnet.public.cidr_block
}

output "private_webapp_subnet_id" {
  description = "Private Web/App subnet ID."
  value       = aws_subnet.private_webapp.id
}

output "private_webapp_subnet_cidr" {
  description = "Private Web/App subnet CIDR."
  value       = aws_subnet.private_webapp.cidr_block
}

output "private_corp_subnet_id" {
  description = "Private Corporate subnet ID."
  value       = aws_subnet.private_corp.id
}

output "private_corp_subnet_cidr" {
  description = "Private Corporate subnet CIDR."
  value       = aws_subnet.private_corp.cidr_block
}

output "control_plane_public_ip" {
  description = "Elastic public IP for DNS records and NetBird HTTPS/STUN."
  value       = aws_eip.control_plane.public_ip
}

output "control_plane_instance_id" {
  description = "Control-Plane EC2 instance ID."
  value       = aws_instance.control_plane.id
}

output "control_plane_data_volume_id" {
  description = "Encrypted persistent Control-Plane data volume ID."
  value       = aws_ebs_volume.control_plane_data.id
}

output "routing_peer_instance_id" {
  description = "Private Routing Peer EC2 instance ID (null when enable_routing_peer = false)."
  value       = try(aws_instance.routing_peer[0].id, null)
}

output "routing_peer_private_ip" {
  description = "Private IP used by the Routing Peer (null when enable_routing_peer = false)."
  value       = try(aws_instance.routing_peer[0].private_ip, null)
}

output "webapp_target_private_ip" {
  description = "Optional Web/App verification target private IP."
  value       = try(aws_instance.private_webapp_target[0].private_ip, null)
}

output "corp_target_private_ip" {
  description = "Optional Corporate verification target private IP."
  value       = try(aws_instance.private_corp_target[0].private_ip, null)
}

output "next_steps" {
  description = "DNS, TLS, SSM, and Routing Peer enrollment hints."
  value       = <<-EOT
    Create admin and portal DNS records pointing to ${aws_eip.control_plane.public_ip}.
    Deploy the reviewed infra/docker-compose.yml plus docker-compose.tls.yml on the Control-Plane EC2.
    Use HTTP-01 on port 80, HTTPS/gRPC/Relay on 443, and STUN on UDP 3478.
    Use AWS Systems Manager Session Manager when enable_ssm is true; public SSH is disabled unless admin_ssh_cidr_blocks is non-empty.
    The Routing Peer has no public IP or public ingress. With NAT enabled it can reach package repositories and NetBird control-plane endpoints; without NAT, provide private egress before enrollment.
    Enroll it with the MANGO-Routers Setup Key via routing_peer_setup_key_ssm_parameter_name.
  EOT
}
