from fastapi import APIRouter, Depends
from typing import List
from ..schemas import CompanyResponse
from ..services.pms_mysql_service import fetch_pms_companies
from ..services.auth_service import get_current_user
from ..models.user import User

router = APIRouter(prefix="/companies", tags=["PMS Company Management"])

@router.get("", response_model=List[CompanyResponse])
def list_companies(current_user: User = Depends(get_current_user)):
    """
    Fetches all official companies from MySQL pms.company table.
    """
    companies = fetch_pms_companies()
    return companies
