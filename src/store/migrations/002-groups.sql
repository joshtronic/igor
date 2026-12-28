ALTER TABLE projects
  ADD COLUMN lead_id INTEGER REFERENCES projects (project_id);
