FROM alpine:3.20

RUN apk add --no-cache iproute2 nftables dnsmasq tcpdump curl bash jq
COPY deploy/gns3/images/router/entrypoint.sh /usr/local/bin/router-entrypoint.sh
RUN chmod +x /usr/local/bin/router-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/router-entrypoint.sh"]
