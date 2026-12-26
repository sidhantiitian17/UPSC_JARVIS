"""Explicit owner preview/install; output contains metadata only except explicit local opening."""
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.annotations import AnnotationConflict
from jarvis.gate.scoring import awaiting_gate_session_id
from jarvis.pyq import ncert_tags as tags
from jarvis.state import AppState

class NcertRecoveryPreviewIn(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    document_id:int=Field(ge=1)
    question_ids:list[str]=Field(min_length=1,max_length=100)

class NcertRecoveryInstallIn(NcertRecoveryPreviewIn):
    digest:str=Field(pattern=r'^[a-f0-9]{64}$')
    confirmed:bool

class NcertRecoveryOpenIn(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    document_id:int=Field(ge=1)
    question_id:str=Field(min_length=1,max_length=128)


def build_router(state:AppState)->APIRouter:
    router=APIRouter(prefix='/ncert-tags',tags=['ncert-tags'])
    def call(response:Response, f, *args):
        response.headers['Cache-Control']='no-store'
        try:
            with state.lock:
                if awaiting_gate_session_id(state.conn) is not None:
                    raise HTTPException(409, 'Finish the pending recall gate first.')
                return f(state.conn,*args)
        except AnnotationConflict as exc:
            raise HTTPException(409,str(exc)) from None
        except KeyError:
            raise HTTPException(404,'Tag or source not available.') from None
        except (ValueError,TypeError):
            raise HTTPException(422,'Invalid local tag request or ledger.') from None

    @router.get('/roster')
    def roster(year:int,paper:str,response:Response):
        return {'rows':call(response,tags.roster,year,paper)}

    @router.post('/preview')
    def preview(body:NcertRecoveryPreviewIn,response:Response):
        return call(response,tags.preview,body.document_id,body.question_ids)

    @router.post('/install')
    def install(body:NcertRecoveryInstallIn,response:Response):
        return call(response,tags.install,body.document_id,body.question_ids,body.digest,body.confirmed)

    @router.get('/document/{document_id}')
    def listing(document_id:int,response:Response):
        return call(response,tags.listing,document_id)

    @router.post('/open')
    def open_tag(body:NcertRecoveryOpenIn,response:Response):
        return call(response,tags.open_tag,body.document_id,body.question_id)

    return router
