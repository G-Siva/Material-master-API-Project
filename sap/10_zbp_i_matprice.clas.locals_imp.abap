*"* Local types of class ZBP_I_MATPRICE (tab "Local Types" in ADT).
*"* The global class itself is generated empty by ADT:
*"*   CLASS zbp_i_matprice DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zi_matprice.

CLASS lhc_matprice DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    CONSTANTS:
      BEGIN OF c_actvt,
        create TYPE c LENGTH 2 VALUE '01',
        change TYPE c LENGTH 2 VALUE '02',
        delete TYPE c LENGTH 2 VALUE '06',
      END OF c_actvt.

    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR MatPrice RESULT result.

    METHODS validaterequired FOR VALIDATE ON SAVE
      IMPORTING keys FOR MatPrice~validateRequired.
    METHODS validateprice FOR VALIDATE ON SAVE
      IMPORTING keys FOR MatPrice~validatePrice.
    METHODS validateplant FOR VALIDATE ON SAVE
      IMPORTING keys FOR MatPrice~validatePlant.
    METHODS validatecurrency FOR VALIDATE ON SAVE
      IMPORTING keys FOR MatPrice~validateCurrency.
    METHODS validateunique FOR VALIDATE ON SAVE
      IMPORTING keys FOR MatPrice~validateUnique.

    METHODS has_activity
      IMPORTING iv_actvt          TYPE c
      RETURNING VALUE(rv_allowed) TYPE abap_bool.
ENDCLASS.

CLASS lhc_matprice IMPLEMENTATION.

  METHOD has_activity.
    " Checks the user's SAP authorisation (PFCG role) for object ZMATPRICE.
    " Plant-level read restriction is done by the access control (DCL).
    AUTHORITY-CHECK OBJECT 'ZMATPRICE'
      ID 'ACTVT'  FIELD iv_actvt
      ID 'ZWERKS' DUMMY.
    rv_allowed = xsdbool( sy-subrc = 0 ).
  ENDMETHOD.

  METHOD get_global_authorizations.
    IF requested_authorizations-%create = if_abap_behv=>mk-on.
      result-%create = COND #( WHEN has_activity( c_actvt-create ) = abap_true
                               THEN if_abap_behv=>auth-allowed ELSE if_abap_behv=>auth-unauthorized ).
    ENDIF.
    IF requested_authorizations-%update = if_abap_behv=>mk-on.
      result-%update = COND #( WHEN has_activity( c_actvt-change ) = abap_true
                               THEN if_abap_behv=>auth-allowed ELSE if_abap_behv=>auth-unauthorized ).
    ENDIF.
    IF requested_authorizations-%delete = if_abap_behv=>mk-on.
      result-%delete = COND #( WHEN has_activity( c_actvt-delete ) = abap_true
                               THEN if_abap_behv=>auth-allowed ELSE if_abap_behv=>auth-unauthorized ).
    ENDIF.
  ENDMETHOD.

  METHOD validaterequired.
    READ ENTITIES OF zi_matprice IN LOCAL MODE
      ENTITY MatPrice
        FIELDS ( Material Plant Description Price Currency ValidFrom AppUser )
        WITH CORRESPONDING #( keys )
      RESULT DATA(lt_prices).

    LOOP AT lt_prices INTO DATA(ls_price).
      APPEND VALUE #( %tky = ls_price-%tky %state_area = 'VALIDATE_REQUIRED' ) TO reported-matprice.

      IF ls_price-Material IS INITIAL OR ls_price-Plant IS INITIAL OR ls_price-Description IS INITIAL
         OR ls_price-Currency IS INITIAL OR ls_price-ValidFrom IS INITIAL
         OR ls_price-AppUser IS INITIAL.
        APPEND VALUE #( %tky = ls_price-%tky ) TO failed-matprice.
        APPEND VALUE #( %tky        = ls_price-%tky
                        %state_area = 'VALIDATE_REQUIRED'
                        %msg        = new_message_with_text(
                                        severity = if_abap_behv_message=>severity-error
                                        text     = 'Material, plant, description, currency, valid-from date and app user are required' ) )
          TO reported-matprice.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

  METHOD validateprice.
    READ ENTITIES OF zi_matprice IN LOCAL MODE
      ENTITY MatPrice
        FIELDS ( Price )
        WITH CORRESPONDING #( keys )
      RESULT DATA(lt_prices).

    LOOP AT lt_prices INTO DATA(ls_price).
      APPEND VALUE #( %tky = ls_price-%tky %state_area = 'VALIDATE_PRICE' ) TO reported-matprice.

      IF ls_price-Price <= 0.
        APPEND VALUE #( %tky = ls_price-%tky ) TO failed-matprice.
        APPEND VALUE #( %tky           = ls_price-%tky
                        %state_area    = 'VALIDATE_PRICE'
                        %msg           = new_message_with_text(
                                           severity = if_abap_behv_message=>severity-error
                                           text     = 'Price must be greater than zero' )
                        %element-Price = if_abap_behv=>mk-on )
          TO reported-matprice.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

  METHOD validateplant.
    DATA lv_exists TYPE abap_bool.

    READ ENTITIES OF zi_matprice IN LOCAL MODE
      ENTITY MatPrice
        FIELDS ( Plant )
        WITH CORRESPONDING #( keys )
      RESULT DATA(lt_prices).

    LOOP AT lt_prices INTO DATA(ls_price).
      APPEND VALUE #( %tky = ls_price-%tky %state_area = 'VALIDATE_PLANT' ) TO reported-matprice.

      CLEAR lv_exists.
      IF ls_price-Plant IS NOT INITIAL.
        SELECT SINGLE @abap_true FROM I_Plant
          WHERE Plant = @ls_price-Plant
          INTO @lv_exists.
      ENDIF.

      IF lv_exists = abap_false.
        APPEND VALUE #( %tky = ls_price-%tky ) TO failed-matprice.
        APPEND VALUE #( %tky           = ls_price-%tky
                        %state_area    = 'VALIDATE_PLANT'
                        %msg           = new_message_with_text(
                                           severity = if_abap_behv_message=>severity-error
                                           text     = |Plant { ls_price-Plant } does not exist| )
                        %element-Plant = if_abap_behv=>mk-on )
          TO reported-matprice.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

  METHOD validatecurrency.
    DATA lv_exists TYPE abap_bool.

    READ ENTITIES OF zi_matprice IN LOCAL MODE
      ENTITY MatPrice
        FIELDS ( Currency )
        WITH CORRESPONDING #( keys )
      RESULT DATA(lt_prices).

    LOOP AT lt_prices INTO DATA(ls_price).
      APPEND VALUE #( %tky = ls_price-%tky %state_area = 'VALIDATE_CURRENCY' ) TO reported-matprice.

      CLEAR lv_exists.
      IF ls_price-Currency IS NOT INITIAL.
        SELECT SINGLE @abap_true FROM I_Currency
          WHERE Currency = @ls_price-Currency
          INTO @lv_exists.
      ENDIF.

      IF lv_exists = abap_false.
        APPEND VALUE #( %tky = ls_price-%tky ) TO failed-matprice.
        APPEND VALUE #( %tky              = ls_price-%tky
                        %state_area       = 'VALIDATE_CURRENCY'
                        %msg              = new_message_with_text(
                                              severity = if_abap_behv_message=>severity-error
                                              text     = |Currency { ls_price-Currency } is not valid| )
                        %element-Currency = if_abap_behv=>mk-on )
          TO reported-matprice.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

  METHOD validateunique.
    DATA lv_exists TYPE abap_bool.

    READ ENTITIES OF zi_matprice IN LOCAL MODE
      ENTITY MatPrice
        FIELDS ( Material Plant )
        WITH CORRESPONDING #( keys )
      RESULT DATA(lt_prices).

    LOOP AT lt_prices INTO DATA(ls_price).
      APPEND VALUE #( %tky = ls_price-%tky %state_area = 'VALIDATE_UNIQUE' ) TO reported-matprice.

      CLEAR lv_exists.
      SELECT SINGLE @abap_true FROM zmat_price
        WHERE material   =  @ls_price-Material
          AND plant      =  @ls_price-Plant
          AND price_uuid <> @ls_price-PriceUuid
        INTO @lv_exists.

      IF lv_exists = abap_true.
        APPEND VALUE #( %tky = ls_price-%tky ) TO failed-matprice.
        APPEND VALUE #( %tky              = ls_price-%tky
                        %state_area       = 'VALIDATE_UNIQUE'
                        %msg              = new_message_with_text(
                                              severity = if_abap_behv_message=>severity-error
                                              text     = |Material { ls_price-Material } already has a price for plant { ls_price-Plant }| )
                        %element-Material = if_abap_behv=>mk-on
                        %element-Plant    = if_abap_behv=>mk-on )
          TO reported-matprice.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.


CLASS lsc_zi_matprice DEFINITION INHERITING FROM cl_abap_behavior_saver.
  PROTECTED SECTION.
    METHODS save_modified REDEFINITION.
  PRIVATE SECTION.
    METHODS new_uuid RETURNING VALUE(rv_uuid) TYPE sysuuid_x16.
ENDCLASS.

CLASS lsc_zi_matprice IMPLEMENTATION.

  METHOD new_uuid.
    TRY.
        rv_uuid = cl_system_uuid=>create_uuid_x16_static( ).
      CATCH cx_uuid_error.
        CLEAR rv_uuid.
    ENDTRY.
  ENDMETHOD.

  METHOD save_modified.
    " Writes one change-log row per create / update / delete. Runs in the same
    " database transaction as the data change, so the log and data always match.
    DATA lt_log     TYPE STANDARD TABLE OF zmat_price_log WITH EMPTY KEY.
    DATA lv_now     TYPE timestampl.
    DATA lv_details TYPE string.

    GET TIME STAMP FIELD lv_now.
    DATA(lv_user) = cl_abap_context_info=>get_user_technical_name( ).

    LOOP AT create-matprice INTO DATA(ls_create).
      APPEND VALUE #( client     = sy-mandt
                      log_uuid   = new_uuid( )
                      price_uuid = ls_create-PriceUuid
                      material   = ls_create-Material
                      plant      = ls_create-Plant
                      action     = 'C'
                      details    = |{ ls_create-Description }: { ls_create-Price } { ls_create-Currency }, valid from { ls_create-ValidFrom DATE = ISO }|
                      app_user   = ls_create-AppUser
                      changed_by = lv_user
                      changed_at = lv_now ) TO lt_log.
    ENDLOOP.

    LOOP AT update-matprice INTO DATA(ls_update).
      CLEAR lv_details.
      IF ls_update-%control-Description = if_abap_behv=>mk-on.
        lv_details = |{ lv_details }Description: { ls_update-Description }; |.
      ENDIF.
      IF ls_update-%control-Price = if_abap_behv=>mk-on.
        lv_details = |{ lv_details }Price: { ls_update-Price }; |.
      ENDIF.
      IF ls_update-%control-Currency = if_abap_behv=>mk-on.
        lv_details = |{ lv_details }Currency: { ls_update-Currency }; |.
      ENDIF.
      IF ls_update-%control-ValidFrom = if_abap_behv=>mk-on.
        lv_details = |{ lv_details }Valid from: { ls_update-ValidFrom DATE = ISO }; |.
      ENDIF.

      " The web app stamps AppUser just before a delete; that alone is not logged.
      IF lv_details IS INITIAL.
        CONTINUE.
      ENDIF.

      SELECT SINGLE material, plant FROM zmat_price
        WHERE price_uuid = @ls_update-PriceUuid
        INTO @DATA(ls_keys_u).

      APPEND VALUE #( client     = sy-mandt
                      log_uuid   = new_uuid( )
                      price_uuid = ls_update-PriceUuid
                      material   = ls_keys_u-material
                      plant      = ls_keys_u-plant
                      action     = 'U'
                      details    = lv_details
                      app_user   = ls_update-AppUser
                      changed_by = lv_user
                      changed_at = lv_now ) TO lt_log.
      CLEAR ls_keys_u.
    ENDLOOP.

    LOOP AT delete-matprice INTO DATA(ls_delete).
      " AppUser was stamped by the web app right before the delete.
      SELECT SINGLE material, plant, app_user FROM zmat_price
        WHERE price_uuid = @ls_delete-PriceUuid
        INTO @DATA(ls_keys_d).

      APPEND VALUE #( client     = sy-mandt
                      log_uuid   = new_uuid( )
                      price_uuid = ls_delete-PriceUuid
                      material   = ls_keys_d-material
                      plant      = ls_keys_d-plant
                      action     = 'D'
                      details    = 'Entry deleted'
                      app_user   = ls_keys_d-app_user
                      changed_by = lv_user
                      changed_at = lv_now ) TO lt_log.
      CLEAR ls_keys_d.
    ENDLOOP.

    IF lt_log IS NOT INITIAL.
      INSERT zmat_price_log FROM TABLE @lt_log.
    ENDIF.
  ENDMETHOD.

ENDCLASS.
