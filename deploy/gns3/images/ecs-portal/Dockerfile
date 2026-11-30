FROM mango-gns3-portal:local
RUN apk add --no-cache iproute2
COPY deploy/gns3/images/ecs-portal/entrypoint.sh /usr/local/bin/ecs-portal-entrypoint.sh
RUN chmod +x /usr/local/bin/ecs-portal-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/ecs-portal-entrypoint.sh"]
