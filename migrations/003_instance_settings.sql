-- A single installation, independent of individual Git connections.
CREATE TABLE instance_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  public_url text NOT NULL,
  github_client_id text NOT NULL,
  github_secret_encrypted text NOT NULL
);
