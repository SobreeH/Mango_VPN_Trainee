FROM caddy:2.8-alpine
RUN apk add --no-cache iproute2
COPY deploy/gns3/images/alb-caddy/Caddyfile.aws-c2 /etc/caddy/Caddyfile
COPY deploy/gns3/.local/lab-server.crt /etc/caddy/certs/lab-server.crt
COPY deploy/gns3/.local/lab-server.key /etc/caddy/certs/lab-server.key
COPY deploy/gns3/.local/lab-setup /srv/lab-setup
COPY deploy/gns3/images/alb-caddy/entrypoint.sh /usr/local/bin/alb-entrypoint.sh
RUN chmod +x /usr/local/bin/alb-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/alb-entrypoint.sh"]
