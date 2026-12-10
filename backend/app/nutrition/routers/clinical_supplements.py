from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    status,
)
from fastapi.responses import StreamingResponse

from app.admin.dependencies import AdminUser
from app.auth.cookies import require_trusted_origin
from app.entitlements.enums import EntitlementCode
from app.entitlements.service import require_entitlement
from app.media.uploads import bounded_upload_form, multipart_openapi
from app.nutrition.clinical_service import (
    ClinicalError,
    authorize_lab_access,
    claim_review,
    delete_lab,
    list_lab_requests,
    list_labs,
    list_physician_labs,
    open_lab,
    request_labs,
    require_physician,
    review_lab_document,
    review_queue,
    transition_lab_request,
    upload_lab,
)
from app.nutrition.enums import (
    NutritionLabRequestStatus,
    NutritionSupplementOrderStatus,
)
from app.nutrition.schemas import (
    NutritionLabDocumentResponse,
    NutritionLabRequestCreatedResponse,
    NutritionLabRequestMutationResponse,
    NutritionLabRequestResponse,
    NutritionLabUploadResponse,
    NutritionReviewClaimResponse,
    NutritionSupplementCatalogueResponse,
    NutritionSupplementOrderResponse,
    PhysicianLabRequestInput,
    PhysicianLabRequestTransitionInput,
    PhysicianLabReviewInput,
    PhysicianQueueView,
    PhysicianReviewQueueItemResponse,
    PhysicianSupplementOrderInput,
    PrivateAccessGrantResponse,
    SupplementAcknowledgementInput,
    SupplementCatalogueInput,
    SupplementTransitionInput,
)
from app.nutrition.security import (
    PrivateAccessError,
    RateLimitExceeded,
    create_private_access_token,
    verify_private_access_token,
)
from app.nutrition.supplement_service import (
    SupplementError,
    acknowledge_order,
    create_order,
    list_catalogue,
    list_physician_orders,
    list_user_orders,
    save_catalogue,
    transition_order,
    update_order,
)
from app.nutrition.uploads import LabUploadForm

from .shared import NUTRITION_PREFIX, AppSettings, CurrentUser, DatabaseSession

router = APIRouter(prefix=NUTRITION_PREFIX)


def _clinical_error(error: ClinicalError) -> HTTPException:
    error_status = (
        status.HTTP_404_NOT_FOUND if error.code.endswith("NOT_FOUND") else status.HTTP_409_CONFLICT
    )
    if error.code == "PHYSICIAN_ROLE_REQUIRED":
        error_status = status.HTTP_403_FORBIDDEN
    if error.code in {"INVALID_LAB_DOCUMENT", "LAB_DOCUMENT_TOO_LARGE"}:
        error_status = status.HTTP_422_UNPROCESSABLE_CONTENT
    return HTTPException(status_code=error_status, detail={"code": error.code})


@router.post(
    "/labs",
    openapi_extra=multipart_openapi(LabUploadForm),
    response_model=NutritionLabUploadResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
async def create_lab_document(
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    settings: AppSettings,
) -> NutritionLabUploadResponse:
    from app.nutrition.router import _consume_nutrition_rate_limit

    require_entitlement(db, user.id, EntitlementCode.NUTRITION_LABS_MANAGE)
    try:
        await _consume_nutrition_rate_limit(
            request,
            db,
            user.id,
            settings,
            operation="nutrition_lab_upload",
            limit=settings.nutrition_lab_upload_rate_limit,
        )
        async with bounded_upload_form(
            request,
            LabUploadForm,
            max_bytes=settings.nutrition_lab_max_bytes,
            max_fields=35,
            list_fields=("request_ids",),
        ) as form:
            return NutritionLabUploadResponse.model_validate(
                await upload_lab(
                    db,
                    user.id,
                    form.file,
                    settings,
                    test_date=form.test_date,
                    laboratory_name=form.laboratory_name,
                    user_note=form.user_note,
                    category=form.category,
                    request_id=form.request_id,
                    request_ids=form.request_ids,
                )
            )
    except RateLimitExceeded as error:
        raise HTTPException(
            status_code=429,
            detail={"code": "RATE_LIMIT_EXCEEDED"},
            headers={"Retry-After": str(error.retry_after_seconds)},
        ) from None
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.get("/labs", response_model=list[NutritionLabDocumentResponse])
def read_lab_documents(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionLabDocumentResponse]:
    return [NutritionLabDocumentResponse.model_validate(item) for item in list_labs(db, user.id)]


@router.get("/labs/{document_id}/file")
def download_lab_document(
    document_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
    token: Annotated[str | None, Query()] = None,
) -> StreamingResponse:
    try:
        if token is None:
            raise PrivateAccessError
        verify_private_access_token(
            settings,
            token,
            actor_user_id=user.id,
            resource_id=document_id,
            purpose="nutrition_lab",
        )
        handle, content_type, filename = open_lab(db, user.id, document_id, settings)
    except PrivateAccessError:
        raise HTTPException(
            status_code=403, detail={"code": "PRIVATE_ACCESS_TOKEN_REQUIRED"}
        ) from None
    except ClinicalError as error:
        raise _clinical_error(error) from None
    return StreamingResponse(
        handle,
        media_type=content_type,
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.post(
    "/labs/{document_id}/access-grant",
    response_model=PrivateAccessGrantResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def grant_lab_document_access(
    document_id: UUID, db: DatabaseSession, user: CurrentUser, settings: AppSettings
) -> PrivateAccessGrantResponse:
    try:
        authorize_lab_access(db, user.id, document_id)
    except ClinicalError as error:
        raise _clinical_error(error) from None
    token = create_private_access_token(
        settings,
        actor_user_id=user.id,
        resource_id=document_id,
        purpose="nutrition_lab",
    )
    return PrivateAccessGrantResponse.model_validate(
        {
            "access_url": f"/api/v1/nutrition/labs/{document_id}/file?token={token}",
            "expires_in_seconds": settings.private_file_access_ttl_seconds,
        }
    )


@router.delete(
    "/labs/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def remove_lab_document(
    document_id: UUID, db: DatabaseSession, user: CurrentUser, settings: AppSettings
) -> None:
    try:
        delete_lab(db, user.id, document_id, settings)
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.get("/physician/reviews", response_model=list[PhysicianReviewQueueItemResponse])
def read_physician_queue(
    db: DatabaseSession,
    user: CurrentUser,
    view: PhysicianQueueView = "pending",
) -> list[PhysicianReviewQueueItemResponse]:
    try:
        return [
            PhysicianReviewQueueItemResponse.model_validate(item)
            for item in review_queue(db, user.id, view)
        ]
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.get("/physician/access")
def read_physician_access(db: DatabaseSession, user: CurrentUser) -> dict[str, bool]:
    try:
        require_physician(db, user.id)
    except ClinicalError as error:
        raise _clinical_error(error) from None
    return {"authorized": True}


@router.get("/lab-requests", response_model=list[NutritionLabRequestResponse])
def read_user_lab_requests(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionLabRequestResponse]:
    return [
        NutritionLabRequestResponse.model_validate(item) for item in list_lab_requests(db, user.id)
    ]


@router.get(
    "/physician/plans/{plan_id}/labs",
    response_model=list[NutritionLabDocumentResponse],
)
def read_physician_lab_documents(
    plan_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> list[NutritionLabDocumentResponse]:
    try:
        return [
            NutritionLabDocumentResponse.model_validate(item)
            for item in list_physician_labs(db, user.id, plan_id)
        ]
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.put(
    "/physician/labs/{document_id}/review",
    response_model=NutritionLabDocumentResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_physician_lab_review(
    document_id: UUID,
    payload: PhysicianLabReviewInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionLabDocumentResponse:
    try:
        return NutritionLabDocumentResponse.model_validate(
            review_lab_document(
                db,
                user.id,
                document_id,
                payload.review_status,
                payload.notes,
            )
        )
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.put(
    "/physician/lab-requests/{request_id}",
    response_model=NutritionLabRequestMutationResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_physician_lab_request(
    request_id: UUID,
    payload: PhysicianLabRequestTransitionInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionLabRequestMutationResponse:
    if payload.status not in {
        NutritionLabRequestStatus.REVIEWED,
        NutritionLabRequestStatus.CANCELLED,
    }:
        raise HTTPException(status_code=422, detail={"code": "INVALID_LAB_REQUEST_TRANSITION"})
    try:
        return NutritionLabRequestMutationResponse.model_validate(
            transition_lab_request(db, user.id, request_id, payload.status)
        )
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.post(
    "/physician/reviews/{review_id}/claim",
    response_model=NutritionReviewClaimResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def claim_physician_review(
    review_id: UUID, db: DatabaseSession, user: CurrentUser
) -> NutritionReviewClaimResponse:
    try:
        return NutritionReviewClaimResponse.model_validate(claim_review(db, user.id, review_id))
    except ClinicalError as error:
        raise _clinical_error(error) from None


@router.post(
    "/physician/plans/{plan_id}/request-labs",
    response_model=NutritionLabRequestCreatedResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def create_physician_lab_request(
    plan_id: UUID,
    payload: PhysicianLabRequestInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionLabRequestCreatedResponse:
    try:
        return NutritionLabRequestCreatedResponse.model_validate(
            request_labs(
                db,
                user.id,
                plan_id,
                payload.expected_plan_revision_id,
                payload.requested_tests,
                payload.user_visible_reason,
            )
        )
    except ClinicalError as error:
        raise _clinical_error(error) from None


def _supplement_error(error: SupplementError) -> HTTPException:
    error_status = (
        status.HTTP_403_FORBIDDEN
        if error.code == "PHYSICIAN_ROLE_REQUIRED"
        else status.HTTP_409_CONFLICT
    )
    if error.code.endswith("NOT_FOUND"):
        error_status = status.HTTP_404_NOT_FOUND
    return HTTPException(status_code=error_status, detail={"code": error.code})


@router.get(
    "/supplements/catalogue",
    response_model=list[NutritionSupplementCatalogueResponse],
)
def read_supplement_catalogue(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionSupplementCatalogueResponse]:
    return [
        NutritionSupplementCatalogueResponse.model_validate(item) for item in list_catalogue(db)
    ]


@router.put(
    "/admin/supplements/catalogue",
    response_model=NutritionSupplementCatalogueResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_supplement_catalogue(
    payload: SupplementCatalogueInput, db: DatabaseSession, admin: AdminUser
) -> NutritionSupplementCatalogueResponse:
    del admin
    return NutritionSupplementCatalogueResponse.model_validate(
        save_catalogue(db, payload.model_dump(mode="json"))
    )


@router.post(
    "/physician/plans/{plan_id}/supplement-orders",
    response_model=NutritionSupplementOrderResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_physician_supplement_order(
    plan_id: UUID,
    payload: PhysicianSupplementOrderInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    try:
        data = payload.model_dump(mode="python", exclude={"supplement_id"})
        return NutritionSupplementOrderResponse.model_validate(
            create_order(db, user.id, plan_id, payload.supplement_id, data)
        )
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.get(
    "/physician/plans/{plan_id}/supplement-orders",
    response_model=list[NutritionSupplementOrderResponse],
)
def read_physician_supplement_orders(
    plan_id: UUID, db: DatabaseSession, user: CurrentUser
) -> list[NutritionSupplementOrderResponse]:
    try:
        return [
            NutritionSupplementOrderResponse.model_validate(item)
            for item in list_physician_orders(db, user.id, plan_id)
        ]
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.put(
    "/physician/supplement-orders/{order_id}",
    response_model=NutritionSupplementOrderResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def modify_physician_supplement_order(
    order_id: UUID,
    payload: PhysicianSupplementOrderInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    try:
        data = payload.model_dump(mode="python", exclude={"supplement_id"})
        return NutritionSupplementOrderResponse.model_validate(
            update_order(db, user.id, order_id, payload.supplement_id, data)
        )
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.post(
    "/physician/supplement-orders/{order_id}/transition",
    response_model=NutritionSupplementOrderResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def update_supplement_order_status(
    order_id: UUID,
    payload: SupplementTransitionInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    try:
        return NutritionSupplementOrderResponse.model_validate(
            transition_order(db, user.id, order_id, NutritionSupplementOrderStatus(payload.status))
        )
    except SupplementError as error:
        raise _supplement_error(error) from None


@router.get("/supplement-orders", response_model=list[NutritionSupplementOrderResponse])
def read_user_supplement_orders(
    db: DatabaseSession, user: CurrentUser
) -> list[NutritionSupplementOrderResponse]:
    return [
        NutritionSupplementOrderResponse.model_validate(item)
        for item in list_user_orders(db, user.id)
    ]


@router.post(
    "/supplement-orders/{order_id}/acknowledge",
    response_model=NutritionSupplementOrderResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def acknowledge_supplement_order(
    order_id: UUID,
    payload: SupplementAcknowledgementInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> NutritionSupplementOrderResponse:
    require_entitlement(db, user.id, EntitlementCode.NUTRITION_SUPPLEMENTS_MANAGE)
    try:
        return NutritionSupplementOrderResponse.model_validate(
            acknowledge_order(db, user.id, order_id, payload.adherence_note)
        )
    except SupplementError as error:
        raise _supplement_error(error) from None
