WITH fixture AS (
    INSERT INTO soc_incidents (organization_id, title, analyst_id)
    SELECT member."organizationId", 'Weryfikacja alertu Stage 9', member."userId"
    FROM member JOIN "user" ON "user".id = member."userId"
    WHERE member."organizationId" = :'organization' AND "user".email = :'analyst'
        AND member.role = 'analityk'
    RETURNING organization_id, id
)
INSERT INTO soc_evidence (organization_id, incident_id, source_id, index_name, document_id, snapshot)
SELECT fixture.organization_id, fixture.id, source.id::text, 'wazuh-alerts-fixture', 'stage-9-alert',
    jsonb_build_object('sourceId', source.id, 'indexName', 'wazuh-alerts-fixture',
        'documentId', 'stage-9-alert', 'timestamp', clock_timestamp(), 'agentId', '009',
        'agentName', 'stage-9-host', 'ruleId', '1001', 'ruleLevel', 8,
        'description', 'Alert testowy Stage 9', 'sha256s', '[]'::jsonb, 'ips', '[]'::jsonb, 'users', '[]'::jsonb)
FROM fixture CROSS JOIN (SELECT gen_random_uuid() AS id) source;
