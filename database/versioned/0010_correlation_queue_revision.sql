CREATE TABLE soc_queue_revisions (
    organization_id text PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE,
    revision uuid NOT NULL
);
INSERT INTO soc_queue_revisions (organization_id, revision)
    SELECT organization_id, gen_random_uuid()
    FROM (SELECT DISTINCT organization_id FROM soc_incidents) AS existing;

CREATE FUNCTION soc_bump_queue_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    org text;
BEGIN
    org := CASE WHEN TG_OP='DELETE' THEN OLD.organization_id ELSE NEW.organization_id END;
    INSERT INTO soc_queue_revisions (organization_id, revision)
        SELECT id, gen_random_uuid() FROM organization WHERE id=org
    ON CONFLICT (organization_id) DO UPDATE SET revision=EXCLUDED.revision;
    RETURN NULL;
END
$$;

CREATE TRIGGER soc_queue_membership_changed
AFTER INSERT OR DELETE ON soc_incidents
FOR EACH ROW EXECUTE FUNCTION soc_bump_queue_revision();

CREATE TRIGGER soc_queue_ranking_changed
AFTER UPDATE OF risk_score, status, created_at ON soc_incidents
FOR EACH ROW WHEN (
    OLD.risk_score IS DISTINCT FROM NEW.risk_score OR
    OLD.status IS DISTINCT FROM NEW.status OR
    OLD.created_at IS DISTINCT FROM NEW.created_at
) EXECUTE FUNCTION soc_bump_queue_revision();
