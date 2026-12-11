data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  availability_zone = coalesce(var.availability_zone, data.aws_availability_zones.available.names[0])
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = "${var.project_name}-${var.environment}-vpc" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${var.project_name}-${var.environment}-igw" }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.public_subnet_cidr
  availability_zone       = local.availability_zone
  map_public_ip_on_launch = false
  tags                    = { Name = "${var.project_name}-${var.environment}-public" }
}

resource "aws_subnet" "private_webapp" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = var.private_webapp_subnet_cidr
  availability_zone = local.availability_zone
  tags              = { Name = "${var.project_name}-${var.environment}-private-webapp" }
}

resource "aws_subnet" "private_corp" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = var.private_corp_subnet_cidr
  availability_zone = local.availability_zone
  tags              = { Name = "${var.project_name}-${var.environment}-private-corporate" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = "${var.project_name}-${var.environment}-public" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

resource "aws_eip" "nat" {
  count  = var.enable_nat_gateway ? 1 : 0
  domain = "vpc"
  tags   = { Name = "${var.project_name}-${var.environment}-nat" }
}

resource "aws_nat_gateway" "main" {
  count         = var.enable_nat_gateway ? 1 : 0
  allocation_id = aws_eip.nat[0].id
  subnet_id     = aws_subnet.public.id
  depends_on    = [aws_internet_gateway.main]
  tags          = { Name = "${var.project_name}-${var.environment}-nat" }
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  dynamic "route" {
    for_each = var.enable_nat_gateway ? [aws_nat_gateway.main[0].id] : []
    content {
      cidr_block     = "0.0.0.0/0"
      nat_gateway_id = route.value
    }
  }
  tags = { Name = "${var.project_name}-${var.environment}-private" }
}

resource "aws_route_table_association" "private_webapp" {
  subnet_id      = aws_subnet.private_webapp.id
  route_table_id = aws_route_table.private.id
}

resource "aws_route_table_association" "private_corp" {
  subnet_id      = aws_subnet.private_corp.id
  route_table_id = aws_route_table.private.id
}
