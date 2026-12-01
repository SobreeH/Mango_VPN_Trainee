FROM postgres:16-alpine
ENV PGDATA=/var/lib/postgresql/data/pgdata
RUN apk add --no-cache iproute2
COPY deploy/gns3/images/rds-postgres/entrypoint.sh /usr/local/bin/mango-rds-entrypoint.sh
RUN chmod +x /usr/local/bin/mango-rds-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/mango-rds-entrypoint.sh"]
