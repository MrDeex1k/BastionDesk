CREATE TABLE soc_playbook_versions (
    playbook_id text NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    definition jsonb NOT NULL,
    PRIMARY KEY (playbook_id, version)
);

CREATE TABLE soc_asset_classifications (
    organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    agent_id text NOT NULL,
    classification text NOT NULL CHECK (classification IN ('ordinary', 'critical')),
    PRIMARY KEY (organization_id, source_id, agent_id)
);

CREATE TABLE soc_asset_classification_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    agent_id text NOT NULL,
    previous_classification text,
    classification text NOT NULL,
    actor_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE soc_playbook_plans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id text NOT NULL,
    incident_id uuid NOT NULL,
    playbook_id text NOT NULL,
    version integer NOT NULL,
    input jsonb NOT NULL,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'obsolete', 'cancelled', 'completed')),
    submitted_by text NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL,
    decided_by text,
    decided_at timestamptz,
    decision text CHECK (decision IN ('approve', 'reject')),
    decision_reason text,
    progress jsonb NOT NULL DEFAULT '{}',
    note text,
    FOREIGN KEY (organization_id, incident_id) REFERENCES soc_incidents (organization_id, id) ON DELETE CASCADE,
    FOREIGN KEY (playbook_id, version) REFERENCES soc_playbook_versions (playbook_id, version),
    UNIQUE (organization_id, incident_id, id)
);
CREATE UNIQUE INDEX soc_playbook_active_plan ON soc_playbook_plans (organization_id, incident_id, playbook_id)
    WHERE status IN ('pending', 'approved');
CREATE INDEX soc_playbook_expiry ON soc_playbook_plans (organization_id, expires_at) WHERE status = 'pending';

CREATE TABLE soc_playbook_commands (
    organization_id text NOT NULL,
    incident_id uuid NOT NULL,
    command_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    actor_id text NOT NULL,
    command jsonb NOT NULL,
    PRIMARY KEY (organization_id, incident_id, command_id),
    FOREIGN KEY (organization_id, incident_id, plan_id)
        REFERENCES soc_playbook_plans (organization_id, incident_id, id) ON DELETE CASCADE
);

CREATE TRIGGER soc_playbook_pending_insert
AFTER INSERT ON soc_playbook_plans
FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION soc_bump_queue_revision();

CREATE TRIGGER soc_playbook_pending_update
AFTER UPDATE OF status ON soc_playbook_plans
FOR EACH ROW WHEN ((OLD.status = 'pending') <> (NEW.status = 'pending'))
EXECUTE FUNCTION soc_bump_queue_revision();

CREATE FUNCTION soc_audit_ended_playbook_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO soc_case_history (organization_id, incident_id, actor_id, action, detail)
    VALUES (NEW.organization_id, NEW.incident_id, 'system',
        CASE NEW.status WHEN 'expired' THEN 'playbookExpired'
                        ELSE 'playbookObsolete' END,
        jsonb_build_object('planId', NEW.id, 'playbookId', NEW.playbook_id, 'version', NEW.version));
    RETURN NULL;
END
$$;

CREATE TRIGGER soc_playbook_ended_by_system
AFTER UPDATE OF status ON soc_playbook_plans
FOR EACH ROW WHEN (
    OLD.status IS DISTINCT FROM NEW.status AND
    NEW.status IN ('expired', 'obsolete')
) EXECUTE FUNCTION soc_audit_ended_playbook_plan();

CREATE FUNCTION soc_expire_playbook_plans(org text) RETURNS void LANGUAGE sql AS $$
    UPDATE soc_playbook_plans SET status = 'expired'
    WHERE organization_id = org AND status = 'pending' AND expires_at <= statement_timestamp();
$$;

CREATE FUNCTION soc_reconcile_playbook_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND OLD.incident_id IS NOT NULL AND
        (TG_OP = 'DELETE' OR OLD.incident_id IS DISTINCT FROM NEW.incident_id) AND
        EXISTS (SELECT 1 FROM soc_incidents WHERE organization_id = OLD.organization_id AND id = OLD.incident_id) THEN
        UPDATE soc_playbook_plans SET status = CASE
            WHEN status = 'pending' AND expires_at <= statement_timestamp() THEN 'expired' ELSE 'obsolete' END
        WHERE organization_id = OLD.organization_id AND incident_id = OLD.incident_id
            AND status IN ('pending', 'approved')
            AND (OLD.source_id IS NOT NULL OR input->'reportEvidenceIds' ? OLD.id::text);
    END IF;

    IF TG_OP <> 'DELETE' AND NEW.incident_id IS NOT NULL AND NEW.source_id IS NOT NULL AND
        (TG_OP = 'INSERT' OR OLD.incident_id IS DISTINCT FROM NEW.incident_id) THEN
        UPDATE soc_playbook_plans SET status = CASE
            WHEN status = 'pending' AND expires_at <= statement_timestamp() THEN 'expired' ELSE 'obsolete' END
        WHERE organization_id = NEW.organization_id AND incident_id = NEW.incident_id
            AND status IN ('pending', 'approved');
    END IF;
    RETURN NULL;
END
$$;

CREATE TRIGGER soc_playbook_evidence_changed
AFTER INSERT OR UPDATE OF incident_id OR DELETE ON soc_evidence
FOR EACH ROW EXECUTE FUNCTION soc_reconcile_playbook_evidence();

CREATE FUNCTION soc_cancel_playbooks_on_close() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    WITH ended AS (
        UPDATE soc_playbook_plans SET status = CASE
            WHEN status = 'pending' AND expires_at <= statement_timestamp() THEN 'expired' ELSE 'cancelled' END
        WHERE organization_id = NEW.organization_id AND incident_id = NEW.id
            AND status IN ('pending', 'approved')
        RETURNING id, playbook_id, version, status
    )
    INSERT INTO soc_case_history (organization_id, incident_id, actor_id, action, detail)
    SELECT NEW.organization_id, NEW.id, 'system', 'playbookCancelledOnClose',
        jsonb_build_object('planId', id, 'playbookId', playbook_id, 'version', version)
    FROM ended WHERE status = 'cancelled';
    RETURN NULL;
END
$$;

CREATE TRIGGER soc_playbook_incident_closed
AFTER UPDATE OF status ON soc_incidents
FOR EACH ROW WHEN (OLD.status = 'open' AND NEW.status = 'closed')
EXECUTE FUNCTION soc_cancel_playbooks_on_close();
