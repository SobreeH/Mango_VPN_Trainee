# MikroTik CHR internet gateway for Track B2.
/ip dhcp-client remove [find]
/ip address remove [find where !dynamic]
/ip route remove [find where !dynamic]
/ip firewall filter remove [find where !dynamic]
/ip firewall nat remove [find where !dynamic]
/ip firewall address-list remove [find where !dynamic]
/system identity set name=aws-igw
/ip service disable telnet
/ip service disable ftp
/ip service disable www
/ip service disable api
/ip service disable api-ssl
/ip address add address=203.0.113.2/24 interface=ether1
/ip address add address=203.0.113.10/24 interface=ether1
/ip address add address=203.0.113.20/24 interface=ether1
/ip address add address=10.50.1.1/24 interface=ether2
/ip address add address=10.50.10.1/24 interface=ether3
/ip address add address=172.28.0.2/24 interface=ether4
/ip route add dst-address=0.0.0.0/0 gateway=203.0.113.1
/ip route add dst-address=10.99.0.0/24 gateway=172.28.0.1
/ip route add dst-address=10.20.0.0/16 gateway=172.28.0.1
/ip route add dst-address=10.30.0.0/24 gateway=172.28.0.1
/ip route add dst-address=10.13.13.0/24 gateway=10.50.1.20
/ip dns set servers=1.1.1.1,8.8.8.8
/ip firewall nat add chain=dstnat in-interface=ether1 dst-address=203.0.113.10 protocol=tcp dst-port=80,443 action=dst-nat to-addresses=10.50.1.10
/ip firewall nat add chain=dstnat in-interface=ether1 dst-address=203.0.113.20 protocol=udp dst-port=51820 action=dst-nat to-addresses=10.50.1.20
/ip firewall nat add chain=srcnat out-interface=ether1 src-address=10.50.1.10 action=src-nat to-addresses=203.0.113.10
/ip firewall nat add chain=srcnat out-interface=ether1 src-address=10.50.1.20 action=src-nat to-addresses=203.0.113.20
/ip firewall nat add chain=srcnat out-interface=ether1 src-address-list=vpc_egress action=src-nat to-addresses=203.0.113.2
/ip firewall address-list add list=private_zones address=10.99.0.0/24
/ip firewall address-list add list=private_zones address=10.20.0.0/16
/ip firewall address-list add list=private_zones address=10.30.0.0/24
/ip firewall address-list add list=vpc_egress address=10.50.0.0/16
/ip firewall address-list add list=vpc_egress address=172.28.0.0/24
/ip firewall address-list add list=vpc_egress address=10.99.0.0/24
/ip firewall address-list add list=vpc_egress address=10.20.0.0/16
/ip firewall address-list add list=vpc_egress address=10.30.0.0/24
/ip firewall address-list add list=private_targets address=172.28.0.0/24
/ip firewall address-list add list=private_targets address=10.99.0.0/24
/ip firewall address-list add list=private_targets address=10.20.0.0/16
/ip firewall address-list add list=private_targets address=10.30.0.0/24
/ip firewall filter add chain=forward connection-state=established,related action=accept
/ip firewall filter add chain=forward in-interface=ether1 dst-address=10.50.1.10 protocol=tcp dst-port=80,443 action=accept
/ip firewall filter add chain=forward in-interface=ether1 dst-address=10.50.1.20 protocol=udp dst-port=51820 action=accept
/ip firewall filter add chain=forward src-address=10.50.1.10 dst-address=10.50.10.11 protocol=tcp dst-port=4000 action=accept
/ip firewall filter add chain=forward src-address=10.50.1.10 dst-address=10.50.10.12 protocol=tcp dst-port=3000 action=accept
/ip firewall filter add chain=forward src-address=10.50.10.11 dst-address=10.50.10.13 protocol=tcp dst-port=5432 action=accept
/ip firewall filter add chain=forward src-address=10.50.10.11 dst-address=10.50.1.20 protocol=tcp dst-port=50051 action=accept
/ip firewall filter add chain=forward src-address=10.13.13.0/24 dst-address-list=private_zones action=accept
/ip firewall filter add chain=forward src-address=10.50.0.0/16 out-interface=ether1 protocol=tcp dst-port=53,80,443 action=accept
/ip firewall filter add chain=forward src-address=10.50.0.0/16 out-interface=ether1 protocol=udp dst-port=53,80,443 action=accept
/ip firewall filter add chain=forward src-address=10.50.0.0/16 protocol=icmp action=accept
/ip firewall filter add chain=forward src-address=10.50.0.0/16 dst-address=10.50.0.0/16 protocol=icmp action=accept
/ip firewall filter add chain=forward src-address-list=private_targets dst-address=10.50.0.0/16 action=drop
/ip firewall filter add chain=forward src-address-list=vpc_egress out-interface=ether1 dst-address=!203.0.113.0/24 action=accept comment="vpc-internet-egress"
/ip firewall filter add chain=forward action=drop
