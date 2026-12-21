import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from . import activity as _activity  # noqa: F401  (registers the commit hook)
from .database import Base


def _utc_now() -> datetime:
    return datetime.now(UTC)


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email = Column(String(255), unique=True, nullable=False, index=True)
    username = Column(String(255), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    uploaded_images = relationship(
        "DataInstance",
        back_populates="uploader",
        foreign_keys="DataInstance.uploader_id",
    )
    comments = relationship("ImageComment", back_populates="author")
    classifications = relationship("ImageClassification", back_populates="created_by")
    api_keys = relationship("ApiKey", back_populates="user")
    reviews = relationship("ImageReview", back_populates="reviewer")


class DashboardFolder(Base):
    """A folder on the dashboard: a directory inside one access group.

    Folders nest through ``parent_id`` (NULL = the access-group root). A folder
    is *locked* when it, or any ancestor, is archived; see ``core.locks``.
    """

    __tablename__ = "dashboard_folders"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    meta_group_id = Column(String(255), nullable=False, index=True)
    parent_id = Column(
        UUID(as_uuid=True),
        ForeignKey("dashboard_folders.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    name = Column(String(255), nullable=False)
    # Lower-cased, trimmed name; sibling uniqueness is enforced on it.
    name_key = Column(String(1024), nullable=False)
    description = Column(Text, nullable=True)
    created_by = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    # The folder's own edits and moves into or out of it. The effective
    # "last edited" also folds in descendant projects (computed on read).
    last_activity_at = Column(
        DateTime(timezone=True), server_default=func.now(), nullable=True, index=True
    )
    is_archived = Column(Boolean, default=False, nullable=False, server_default=text("false"))
    archived_at = Column(DateTime(timezone=True), nullable=True)
    archived_by = Column(String(255), nullable=True)

    __table_args__ = (
        # Siblings under a parent folder.
        Index(
            "uix_dashboard_folders_sibling_name",
            "meta_group_id",
            "parent_id",
            "name_key",
            unique=True,
            postgresql_where=text("parent_id IS NOT NULL"),
            sqlite_where=text("parent_id IS NOT NULL"),
        ),
        # Siblings at the access-group root (NULL parents never collide in a
        # plain unique index).
        Index(
            "uix_dashboard_folders_root_name",
            "meta_group_id",
            "name_key",
            unique=True,
            postgresql_where=text("parent_id IS NULL"),
            sqlite_where=text("parent_id IS NULL"),
        ),
    )


class Project(Base):
    __tablename__ = "projects"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False, index=True)
    description = Column(Text, nullable=True)
    meta_group_id = Column(String(255), nullable=False, index=True)
    created_by = Column(String(255), nullable=True)
    is_archived = Column(Boolean, default=False, nullable=False)
    archived_at = Column(DateTime(timezone=True), nullable=True)
    project_type = Column(String(16), nullable=False, server_default="PT1", index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    # Dashboard folder (NULL = access-group root). Folder deletion removes the
    # projects through the application so every project delete is audited;
    # the FK never cascades.
    folder_id = Column(
        UUID(as_uuid=True),
        ForeignKey("dashboard_folders.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    # Any data change inside the project (see core.activity).
    last_activity_at = Column(
        DateTime(timezone=True), server_default=func.now(), nullable=True, index=True
    )
    # Unicode-casefolded "name\ndescription" for dashboard keyword search
    # (SQL lower() is ASCII-only on SQLite and differs from casefold()).
    search_text = Column(Text, nullable=True)

    # Relationships
    images = relationship(
        "DataInstance", back_populates="project", cascade="all, delete-orphan"
    )
    image_classes = relationship(
        "ImageClass", back_populates="project", cascade="all, delete-orphan"
    )
    project_metadata = relationship(
        "ProjectMetadata", back_populates="project", cascade="all, delete-orphan"
    )
    reviews = relationship(
        "ImageReview", back_populates="project", cascade="all, delete-orphan"
    )
    image_groups = relationship(
        "ImageGroup", back_populates="project", cascade="all, delete-orphan"
    )
    inspection_batches = relationship(
        "InspectionBatch", back_populates="project", cascade="all, delete-orphan"
    )
    inspection_parts = relationship(
        "InspectionPart", back_populates="project", cascade="all, delete-orphan"
    )
    model_checkpoints = relationship(
        "ModelCheckpoint", back_populates="project", cascade="all, delete-orphan"
    )


class InspectionBatch(Base):
    __tablename__ = "inspection_batches"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    owner = Column(String(255), nullable=True)
    status = Column(
        String(32), nullable=False, server_default="not_started", index=True
    )
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    project = relationship("Project", back_populates="inspection_batches")
    parts = relationship("InspectionPart", back_populates="batch")

    __table_args__ = (
        UniqueConstraint(
            "project_id", "name", name="uix_inspection_batches_project_name"
        ),
    )


class InspectionPart(Base):
    __tablename__ = "inspection_parts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    batch_id = Column(
        UUID(as_uuid=True),
        ForeignKey("inspection_batches.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    serial_number = Column(String(255), nullable=False)
    display_name = Column(String(255), nullable=True)
    metadata_json = Column("metadata", JSON, nullable=True)
    review_state = Column(
        String(50), nullable=False, server_default="unreviewed", index=True
    )
    # Who last changed ``review_state`` (user email, or "system") and when.
    # Null for parts whose disposition predates this tracking.
    review_state_updated_by = Column(String(255), nullable=True)
    review_state_updated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    project = relationship("Project", back_populates="inspection_parts")
    batch = relationship("InspectionBatch", back_populates="parts")
    metadata_fields = relationship(
        "InspectionPartMetadataField",
        back_populates="part",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "serial_number",
            name="uix_inspection_parts_project_serial_number",
        ),
    )


class InspectionPartMetadataField(Base):
    __tablename__ = "inspection_part_metadata_fields"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )
    part_id = Column(
        UUID(as_uuid=True),
        ForeignKey("inspection_parts.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_ref = Column(String(255), nullable=False)
    source_filename = Column(String(1024), nullable=True)
    field_path = Column(Text, nullable=False)
    field_path_hash = Column(String(64), nullable=False)
    field_name = Column(Text, nullable=False)
    ordinal = Column(Integer, nullable=False)
    value_type = Column(String(16), nullable=False)
    value_json = Column(JSON, nullable=True)
    value_text = Column(Text, nullable=True)
    value_text_hash = Column(String(64), nullable=True)
    value_number = Column(Numeric, nullable=True)
    value_boolean = Column(Boolean, nullable=True)
    created_at = Column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    part = relationship("InspectionPart", back_populates="metadata_fields")

    __table_args__ = (
        CheckConstraint(
            "value_type IN ('string', 'integer', 'number', 'boolean', 'null', 'object', 'array')",
            name="ck_inspection_part_metadata_fields_value_type",
        ),
        UniqueConstraint(
            "part_id",
            "source_ref",
            "field_path_hash",
            name="uix_inspection_part_metadata_fields_part_source_path_hash",
        ),
        Index(
            "ix_inspection_part_metadata_fields_project_path_text",
            "project_id",
            "field_path_hash",
            "value_text_hash",
        ),
        Index(
            "ix_inspection_part_metadata_fields_project_path_number",
            "project_id",
            "field_path_hash",
            "value_number",
        ),
        Index(
            "ix_inspection_part_metadata_fields_project_path_boolean",
            "project_id",
            "field_path_hash",
            "value_boolean",
        ),
        Index(
            "ix_inspection_part_metadata_fields_part_source",
            "part_id",
            "source_ref",
        ),
    )


class ImageGroup(Base):
    __tablename__ = "image_groups"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    identifier = Column(String(255), nullable=False)
    display_name = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    project = relationship("Project", back_populates="image_groups")
    images = relationship("DataInstance", back_populates="group")

    __table_args__ = (
        UniqueConstraint(
            "project_id", "identifier", name="uix_image_groups_project_identifier"
        ),
    )


class DataInstance(Base):
    __tablename__ = "data_instances"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(UUID(as_uuid=True), ForeignKey("projects.id"), nullable=False)
    group_id = Column(
        UUID(as_uuid=True),
        ForeignKey("image_groups.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    filename = Column(String(255), nullable=False)
    object_storage_key = Column(String(1024), nullable=False, unique=True)
    content_type = Column(String(100), nullable=True)
    size_bytes = Column(BigInteger, nullable=True)
    metadata_json = Column(
        "metadata", JSON, nullable=True
    )  # Clear naming to avoid confusion
    # Keep the original column for backward compatibility, but add a new foreign key
    uploaded_by_user_id = Column(String(255), nullable=False)
    uploader_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Deletion / retention fields
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)
    deleted_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    deletion_reason = Column(Text, nullable=True)
    pending_hard_delete_at = Column(DateTime(timezone=True), nullable=True, index=True)
    hard_deleted_at = Column(DateTime(timezone=True), nullable=True)
    hard_deleted_by_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    storage_deleted = Column(Boolean, nullable=False, server_default=text("false"))

    # Relationships
    project = relationship("Project", back_populates="images")
    group = relationship("ImageGroup", back_populates="images")
    uploader = relationship(
        "User", back_populates="uploaded_images", foreign_keys=[uploader_id]
    )
    comments = relationship(
        "ImageComment", back_populates="image", cascade="all, delete-orphan"
    )
    classifications = relationship(
        "ImageClassification", back_populates="image", cascade="all, delete-orphan"
    )
    ml_analyses = relationship(
        "MLAnalysis", back_populates="image", cascade="all, delete-orphan"
    )
    reviews = relationship(
        "ImageReview", back_populates="image", cascade="all, delete-orphan"
    )


class InspectionNcr(Base):
    """A nonconformance report raised against an inspection part.

    Failure and disposition codes are snapshotted (code and description) so a
    later edit to the project's NCR configuration never changes a recorded
    report. ``part_id`` is nulled rather than cascaded when a part is deleted,
    and ``part_serial_number`` keeps the report traceable.
    """

    __tablename__ = "inspection_ncrs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    part_id = Column(
        UUID(as_uuid=True),
        ForeignKey("inspection_parts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    part_serial_number = Column(String(255), nullable=False)
    ncr_number = Column(Integer, nullable=False)
    status = Column(String(16), nullable=False, server_default="open")
    comment = Column(Text, nullable=False)
    failure_code = Column(String(64), nullable=False)
    failure_code_description = Column(String(255), nullable=False, server_default="")
    disposition_code = Column(String(64), nullable=False)
    disposition_code_description = Column(
        String(255), nullable=False, server_default=""
    )
    disposition_instructions = Column(Text, nullable=False)
    version = Column(Integer, nullable=False, server_default="1")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    created_by = Column(String(255), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_by = Column(String(255), nullable=False)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    approved_by = Column(String(255), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    deleted_by = Column(String(255), nullable=True)

    history = relationship(
        "InspectionNcrHistory",
        back_populates="ncr",
        cascade="all, delete-orphan",
        order_by="InspectionNcrHistory.version",
    )

    __table_args__ = (
        UniqueConstraint(
            "project_id", "ncr_number", name="uix_inspection_ncrs_project_number"
        ),
        CheckConstraint(
            "status IN ('open', 'approved')", name="ck_inspection_ncrs_status"
        ),
    )


class InspectionNcrHistory(Base):
    """Append-only change history for a nonconformance report."""

    __tablename__ = "inspection_ncr_history"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    ncr_id = Column(
        UUID(as_uuid=True),
        ForeignKey("inspection_ncrs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    version = Column(Integer, nullable=False)
    # created, updated, approved, deleted
    action = Column(String(32), nullable=False)
    actor = Column(String(255), nullable=False)
    at = Column(DateTime(timezone=True), nullable=False)
    # {field: {"from": old, "to": new}} for every field the action changed.
    changes = Column(JSON, nullable=False)

    ncr = relationship("InspectionNcr", back_populates="history")

    __table_args__ = (
        UniqueConstraint(
            "ncr_id", "version", name="uix_inspection_ncr_history_ncr_version"
        ),
    )


class ImageDeletionEvent(Base):
    __tablename__ = "image_deletion_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_id = Column(
        UUID(as_uuid=True), ForeignKey("data_instances.id"), nullable=False, index=True
    )
    project_id = Column(
        UUID(as_uuid=True), ForeignKey("projects.id"), nullable=False, index=True
    )
    actor_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    action = Column(
        String(32), nullable=False
    )  # soft_delete, force_delete, restore, hard_delete_job
    reason = Column(Text, nullable=True)
    storage_deleted = Column(Boolean, nullable=False, server_default=text("false"))
    previous_state = Column(JSON, nullable=True)
    at = Column(DateTime(timezone=True), server_default=func.now(), index=True)

    # Relationships (optional, not eagerly loaded to avoid overhead)
    # image = relationship("DataInstance")
    # project = relationship("Project")
    # actor = relationship("User")


class ImageClass(Base):
    __tablename__ = "image_classes"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(UUID(as_uuid=True), ForeignKey("projects.id"), nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    # Python-side default gives distinct, ordered timestamps for rows created
    # in one transaction (or within one second on SQLite); lists sort on it.
    created_at = Column(
        DateTime(timezone=True), default=_utc_now, server_default=func.now()
    )
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Class names are unique per project, ignoring case (migration 20261206_0015).
    __table_args__ = (
        Index(
            "uix_image_classes_project_lower_name",
            "project_id",
            text("lower(name)"),
            unique=True,
        ),
    )

    # Relationships
    project = relationship("Project", back_populates="image_classes")
    classifications = relationship(
        "ImageClassification",
        back_populates="image_class",
        cascade="all, delete-orphan",
    )


class ImageClassification(Base):
    __tablename__ = "image_classifications"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_id = Column(
        UUID(as_uuid=True), ForeignKey("data_instances.id"), nullable=False
    )
    class_id = Column(
        UUID(as_uuid=True), ForeignKey("image_classes.id"), nullable=False
    )
    created_by_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    created_at = Column(
        DateTime(timezone=True), default=_utc_now, server_default=func.now()
    )
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # A class is applied to an image at most once (migration 20261206_0015).
    __table_args__ = (
        UniqueConstraint(
            "image_id", "class_id", name="uix_image_classifications_image_class"
        ),
    )

    # Relationships
    image = relationship("DataInstance", back_populates="classifications")
    image_class = relationship("ImageClass", back_populates="classifications")
    created_by = relationship("User", back_populates="classifications")


class ImageComment(Base):
    __tablename__ = "image_comments"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_id = Column(
        UUID(as_uuid=True), ForeignKey("data_instances.id"), nullable=False
    )
    author_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    text = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    image = relationship("DataInstance", back_populates="comments")
    author = relationship("User", back_populates="comments")


class ProjectMetadata(Base):
    __tablename__ = "project_metadata"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(UUID(as_uuid=True), ForeignKey("projects.id"), nullable=False)
    key = Column(String(255), nullable=False)
    value = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    project = relationship("Project", back_populates="project_metadata")

    # Add a unique constraint for project_id and key
    __table_args__ = (
        # Create a unique constraint on project_id and key
        # This ensures each project can only have one entry for each metadata key
        UniqueConstraint(
            "project_id", "key", name="uix_project_metadata_project_id_key"
        ),
    )


class ApiKey(Base):
    __tablename__ = "api_keys"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    key_hash = Column(String(255), nullable=False, unique=True, index=True)
    name = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    last_used_at = Column(DateTime(timezone=True), nullable=True)
    # The groups the key grants: its creator's groups, as the authenticating proxy
    # asserted them when the key was made (VISTA_AUTH_BACKEND=custom). NULL for a
    # key made before that, or under another backend: the owner's recorded groups
    # apply instead (core.group_snapshot).
    groups = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    user = relationship("User", back_populates="api_keys")


class ModelCheckpoint(Base):
    """Model checkpoint registered for Analyze execution."""

    __tablename__ = "model_checkpoints"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    meta_group_id = Column(String(255), nullable=False, index=True)
    filename = Column(String(255), nullable=False)
    object_storage_key = Column(String(1024), nullable=False, unique=True)
    content_type = Column(String(100), nullable=True)
    size_bytes = Column(BigInteger, nullable=False)
    sha256 = Column(String(64), nullable=False, index=True)
    model_family = Column(String(32), nullable=False, index=True)
    model_version = Column(String(100), nullable=True)
    parameter_count = Column(BigInteger, nullable=True)
    diagnostics = Column(JSON, nullable=False)
    uploaded_by_user_id = Column(String(255), nullable=False)
    created_at = Column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    project = relationship("Project", back_populates="model_checkpoints")


class MLAnalysis(Base):
    """Represents one ML analysis job for a given image and model."""

    __tablename__ = "ml_analyses"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_id = Column(
        UUID(as_uuid=True),
        ForeignKey("data_instances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    model_name = Column(String(255), nullable=False, index=True)
    model_version = Column(String(100), nullable=False)
    status = Column(
        String(40), nullable=False, index=True, default="queued"
    )  # queued, processing, completed, failed
    error_message = Column(Text, nullable=True)
    parameters = Column(JSON, nullable=True)
    provenance = Column(JSON, nullable=True)
    requested_by_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    external_job_id = Column(String(255), nullable=True, unique=True)
    priority = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    image = relationship("DataInstance", back_populates="ml_analyses")
    requested_by = relationship("User")
    annotations = relationship(
        "MLAnnotation", back_populates="analysis", cascade="all, delete-orphan"
    )


class MLAnnotation(Base):
    """Individual annotation output for an analysis (box, classification, heatmap ref, etc.)."""

    __tablename__ = "ml_annotations"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    analysis_id = Column(
        UUID(as_uuid=True),
        ForeignKey("ml_analyses.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    annotation_type = Column(
        String(50), nullable=False, index=True
    )  # classification, bounding_box, heatmap, segmentation
    class_name = Column(String(255), nullable=True)
    confidence = Column(Float, nullable=True)  # Confidence score 0.0-1.0
    data = Column(JSON, nullable=False)  # dynamic payload: coordinates, arrays, etc.
    storage_path = Column(
        String(1024), nullable=True
    )  # pointer to artifact in object storage
    ordering = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    analysis = relationship("MLAnalysis", back_populates="annotations")


class ImageReview(Base):
    """Tracks review verification status for images in inspection workflows.

    Statuses:
      - unreviewed: default, not yet inspected
      - pass: inspector approved the image
      - reject_pending: inspector rejected, awaiting senior confirmation
      - reject_confirmed: rejection confirmed by senior reviewer
    """

    __tablename__ = "image_reviews"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    image_id = Column(
        UUID(as_uuid=True),
        ForeignKey("data_instances.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    reviewer_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    status = Column(
        String(50), nullable=False, index=True
    )  # pass, reject_pending, reject_confirmed
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # Relationships
    image = relationship("DataInstance", back_populates="reviews")
    project = relationship("Project", back_populates="reviews")
    reviewer = relationship("User", back_populates="reviews")


class UserGroupSnapshot(Base):
    """A user's groups as the authenticating proxy last asserted them.

    One row per (email, group). Written by core.group_snapshot on every proxy
    request that changes them, and read back by every process, so an API-key or
    MCP request for the same user sees the same groups.
    """

    __tablename__ = "user_group_snapshots"

    email = Column(String(255), primary_key=True)
    group_id = Column(String(255), primary_key=True)
    asserted_at = Column(DateTime(timezone=True), nullable=False, index=True)


def search_fold(*parts: str | None) -> str:
    """Normalize text for keyword search: NFKC + casefold."""
    import unicodedata

    joined = "\n".join(p for p in parts if p)
    return unicodedata.normalize("NFKC", joined).casefold()


from sqlalchemy import event as _event  # noqa: E402


@_event.listens_for(Project, "before_insert")
@_event.listens_for(Project, "before_update")
def _project_search_text(_mapper, _connection, target):
    target.search_text = search_fold(target.name, target.description)


# Role assignment, metadata history and part review models live in their own
# modules; import them so they are part of Base.metadata wherever the models are
# loaded (Alembic, tests, the app) and reachable as `models.<Name>`.
from .role_models import UserRole, UserRoleHistory  # noqa: E402
from .metadata_history_models import MetadataChangeBatch, MetadataChangeItem  # noqa: E402
from .part_review_models import InspectionPartReviewEvent  # noqa: E402

# Referencing the re-exports marks the imports as used for static analysis,
# which ignores `noqa` comments.
SPLIT_MODULE_MODELS = (
    UserRole,
    UserRoleHistory,
    MetadataChangeBatch,
    MetadataChangeItem,
    InspectionPartReviewEvent,
)
