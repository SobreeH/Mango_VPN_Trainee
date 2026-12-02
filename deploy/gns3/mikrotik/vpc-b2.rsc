# MikroTik CHR VPC router for Track B2.
/ip dhcp-client remove [find]
/ip address remove [find where !dynamic]
/ip route remove [find where !dynamic]
/ip firewall filter remove [find where !dynamic]
/ip firewall nat remove [find where !dynamic]
/ip firewall address-list remove [find where !dynamic]
/system identity set name=vpc-router
/ip service disable telnet
/ip service disable ftp
/ip service disable www
/ip service disable api
/ip service disable api-ssl
/ip address add address=172.28.0.1/24 interface=ether1
/ip address add address=10.99.0.1/24 interface=ether2
/ip address add address=10.20.0.1/16 interface=ether3
/ip address add address=10.30.0.1/24 interface=ether4
/ip route add dst-address=10.13.13.0/24 gateway=172.28.0.2
/ip route add dst-address=10.50.0.0/16 gateway=172.28.0.2
/ip route add dst-address=0.0.0.0/0 gateway=172.28.0.2
/ip dns set servers=1.1.1.1,8.8.8.8
