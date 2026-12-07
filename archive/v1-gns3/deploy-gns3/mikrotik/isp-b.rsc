# MikroTik CHR configuration for the ISP-B edge router.
/ip dhcp-client remove [find]
/ip address remove [find where !dynamic]
/ip route remove [find where !dynamic]
/ip firewall filter remove [find where !dynamic]
/ip firewall nat remove [find where !dynamic]
/ip firewall address-list remove [find where !dynamic]
/ip dhcp-server remove [find where !dynamic]
/ip dhcp-server network remove [find where !dynamic]
/ip pool remove [find]
/ip dns static remove [find]
/system identity set name=isp-b-router
/ip service disable telnet
/ip service disable ftp
/ip service disable www
/ip service disable api
/ip service disable api-ssl
/ip address add address=203.0.113.22/24 interface=ether1
/ip address add address=192.168.20.1/24 interface=ether2
/ip route add dst-address=0.0.0.0/0 gateway=203.0.113.1
/ip pool add name=isp-b-dhcp ranges=192.168.20.50-192.168.20.150
/ip dhcp-server add name=isp-b-dhcp interface=ether2 address-pool=isp-b-dhcp lease-time=12h disabled=no
/ip dhcp-server network add address=192.168.20.0/24 gateway=192.168.20.1 dns-server=192.168.20.1
/ip dns set servers=1.1.1.1,8.8.8.8 allow-remote-requests=yes
/ip dns static add name=vpn.mango.lab address=203.0.113.10
/ip dns static add name=admin.internal.mango.lab address=10.99.0.10
/ip dns static add name=staff.internal.mango.lab address=10.20.0.10
/ip dns static add name=customer.internal.mango.lab address=10.30.0.10
/ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade
/ip firewall filter add chain=forward connection-state=established,related action=accept
/ip firewall filter add chain=forward out-interface=ether1 dst-address=10.0.0.0/8 action=drop
/ip firewall filter add chain=forward out-interface=ether1 dst-address=172.16.0.0/12 action=drop
/ip firewall filter add chain=forward in-interface=ether2 out-interface=ether1 action=accept
/ip firewall filter add chain=forward in-interface=ether1 out-interface=ether2 action=accept
/ip firewall filter add chain=forward action=drop
