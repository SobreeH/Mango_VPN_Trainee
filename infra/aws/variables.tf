variable "region" {
  description = "AWS region for the Phase 3 deployment."
  type        = string
  default     = "us-east-1"
}

variable "project_name" {
  description = "Short project name used in AWS resource names and tags."
  type        = string
  default     = "mango-vpn"
}

variable "environment" {
  description = "Deployment environment name."
  type        = string
  default     = "phase3"
}

variable "vpc_cidr" {
  description = "CIDR for the MANGO VPN VPC."
  type        = string
  default     = "10.10.0.0/16"
}

variable "public_subnet_cidr" {
  description = "Public subnet for the Control-Plane EC2."
  type        = string
  default     = "10.10.1.0/24"
}

variable "private_webapp_subnet_cidr" {
  description = "Private Web/App subnet. Keep aligned with seed-policies.sh."
  type        = string
  default     = "10.10.20.0/24"
}

variable "private_corp_subnet_cidr" {
  description = "Private Corporate subnet. Keep aligned with seed-policies.sh."
  type        = string
  default     = "10.10.10.0/24"
}

variable "availability_zone" {
  description = "Optional AZ. When null, the first available AZ in region is used."
  type        = string
  default     = null
  nullable    = true
}

variable "control_plane_instance_type" {
  description = "Instance type for the public NetBird Control-Plane EC2."
  type        = string
  default     = "t3.small"
}

variable "routing_peer_instance_type" {
  description = "Instance type for the private headless Routing Peer."
  type        = string
  default     = "t3.micro"
}

variable "target_instance_type" {
  description = "Instance type for optional private verification targets."
  type        = string
  default     = "t3.micro"
}

variable "control_plane_data_volume_gb" {
  description = "Encrypted persistent EBS size for Docker data."
  type        = number
  default     = 30
}

variable "admin_ssh_cidr_blocks" {
  description = "Optional administrator CIDRs for Control-Plane SSH. Empty means no public SSH ingress."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([
      for cidr in var.admin_ssh_cidr_blocks : !contains(["0.0.0.0/0", "::/0"], trimspace(cidr))
    ])
    error_message = "admin_ssh_cidr_blocks must not contain 0.0.0.0/0 or ::/0. Restrict SSH to specific administrator CIDRs or use Session Manager instead."
  }
}

variable "ssh_key_name" {
  description = "Optional existing EC2 key pair name. SSM is preferred for administration."
  type        = string
  default     = null
  nullable    = true
}

variable "enable_ssm" {
  description = "Attach AmazonSSMManagedInstanceCore to all managed EC2 instances."
  type        = bool
  default     = true
}

variable "enable_routing_peer" {
  description = "Create the private headless Routing Peer EC2, its IAM role, and its security group. Set false for Control-Plane-only / Hybrid mode when the Routing Peer runs off-AWS."
  type        = bool
  default     = true
}

variable "enable_nat_gateway" {
  description = "Create a NAT Gateway for private outbound package and NetBird enrollment traffic. It costs money while running."
  type        = bool
  default     = true
}

variable "enable_private_targets" {
  description = "Create the Web/App and Corporate lightweight HTTP verification targets."
  type        = bool
  default     = true
}

variable "routing_peer_setup_key_ssm_parameter_name" {
  description = "Existing SecureString SSM parameter name containing the MANGO-Routers Setup Key. It is read at boot, never stored in Terraform configuration."
  type        = string
  default     = ""
}

variable "enable_ebs_snapshots" {
  description = "Create a Data Lifecycle Manager policy that snapshots the Control-Plane data volume on a daily schedule."
  type        = bool
  default     = true
}

variable "ebs_snapshot_retention_days" {
  description = "Number of daily Control-Plane data-volume snapshots retained before the oldest is deleted."
  type        = number
  default     = 7
}
