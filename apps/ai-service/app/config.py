from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql://orynt:orynt@localhost:5433/orynt"
    gemini_api_key: str = ""

    # "local" = offline hashing embeddings, "gemini" = Google's embedding API
    embedding_provider: Literal["local", "gemini"] = "local"
    gemini_embedding_model: str = "gemini-embedding-001"
    # Must match vector(768) in the database. Changing it needs a new migration.
    embedding_dimensions: int = 768


settings = Settings()