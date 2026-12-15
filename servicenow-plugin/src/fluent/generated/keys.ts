import '@servicenow/sdk/global'

declare global {
    namespace Now {
        namespace Internal {
            interface Keys extends KeysRegistry {
                explicit: {
                    '095a765f53055f944249f301a0490e13': {
                        table: 'sys_app_application'
                        id: '095a765f53055f944249f301a0490e13'
                    }
                    acl_blueprint_read: {
                        table: 'sys_security_acl'
                        id: '9b54d1ad8d894ce390f7efc5e1a2a64a'
                    }
                    acl_blueprint_write: {
                        table: 'sys_security_acl'
                        id: 'ead1a0b1b0a74b7eabf7879aece23fb3'
                    }
                    acl_task_write: {
                        table: 'sys_security_acl'
                        id: '804ac80e168842fe86eeb08e09742297'
                    }
                    app_menu_ci_compass: {
                        table: 'sys_app_application'
                        id: '550f35456b314abda511b41314bb1fe1'
                    }
                    bom_json: {
                        table: 'sys_module'
                        id: '3ea4bc2372224680b7548b93b2f06911'
                    }
                    d15a765f53055f944249f301a0490e39: {
                        table: 'sys_embedded_help_role'
                        id: 'd15a765f53055f944249f301a0490e39'
                    }
                    job_cic_nightly_audit: {
                        table: 'sysauto_script'
                        id: '124115187a6f4ee18dfda1eb73faad47'
                    }
                    package_json: {
                        table: 'sys_module'
                        id: 'f04e5de015964eee8c5490162cd968ff'
                    }
                    prop_ai_connection_alias: {
                        table: 'sys_properties'
                        id: 'b1b7e93cc8af42758c98f8e0e592fa7b'
                    }
                    prop_ai_mode: {
                        table: 'sys_properties'
                        id: '80ca51453efd43f9a3bd3e8ef0bd7c94'
                    }
                    prop_assessment_mode: {
                        table: 'sys_properties'
                        id: 'd5c67a8e057e4f48a6b7ca088c02e018'
                    }
                    prop_db_engine: {
                        table: 'sys_properties'
                        id: 'b32903a66ce4438db8f1456522a10ebb'
                    }
                    rest_cic_compass_v1: {
                        table: 'sys_ws_definition'
                        id: '8a9c5d74bab245dfbf6e712a49f25c2e'
                    }
                    route_get_blueprints: {
                        table: 'sys_ws_operation'
                        id: '2e0f8bdef68a4f28990435aaeb374b3c'
                    }
                    route_get_tasks: {
                        table: 'sys_ws_operation'
                        id: '8c3a3baf930f44a9800d673e334db4ac'
                    }
                    route_remediate_apply: {
                        table: 'sys_ws_operation'
                        id: '1950234a15cc497cbc27fbf3fb11db6f'
                    }
                    route_remediate_preview: {
                        table: 'sys_ws_operation'
                        id: 'f4a4fab799f5400e8216c4b7accb03cc'
                    }
                    route_run_audit: {
                        table: 'sys_ws_operation'
                        id: 'eb01c4890e364026b3e2bd4bce3bb5df'
                    }
                    si_cic_ai_adapter: {
                        table: 'sys_script_include'
                        id: 'ce2e2a658dad49c69415c9ccf05664b9'
                    }
                    si_cic_audit_engine: {
                        table: 'sys_script_include'
                        id: '16f15f9bf9754be68652e4460adce409'
                    }
                    si_cic_ire_remediator: {
                        table: 'sys_script_include'
                        id: '9c9a2b32e50e4445ae44daf3de85f0a0'
                    }
                    si_cic_roi_calculator: {
                        table: 'sys_script_include'
                        id: '0a80fa8e6ad4488895433b4c4972d198'
                    }
                    src_server_CicAiAdapter_js: {
                        table: 'sys_module'
                        id: '5c84582f006c49848eb020cc6fe14525'
                        deleted: true
                    }
                    src_server_CicAuditEngine_js: {
                        table: 'sys_module'
                        id: '27080fda6fc848669999f3ffd35134ca'
                        deleted: true
                    }
                    src_server_CicIreRemediator_js: {
                        table: 'sys_module'
                        id: '8842fc83d1d543cf98d1a9914920abb1'
                        deleted: true
                    }
                    src_server_CicRoiCalculator_js: {
                        table: 'sys_module'
                        id: 'b136f796158d4d59835a310d98b6b952'
                        deleted: true
                    }
                }
                composite: [
                    {
                        table: 'sys_security_acl_role'
                        id: '0089709a9d78467ca272a2491ed27afd'
                        key: {
                            sys_security_acl: '804ac80e168842fe86eeb08e09742297'
                            sys_user_role: {
                                id: '6d45041bc2d748c98c66d15ca656da74'
                                key: {
                                    name: 'x_1900530_ci_compa.cmdb_architect'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '02a3becdca9d433da0e75dce703418d6'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'plain_english_title'
                            language: 'en'
                        }
                    },
                    {
                        table: 'ua_table_licensing_config'
                        id: '02aa84477d4e4855b96d01a9e4f0dc89'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '05c0488a4bdf4a85aea61d0bd9441461'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'blueprint'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '07350a806f0a430b8010882dc33c18ab'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'audit_run'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '07da674af935408c942d6403bc2fb59c'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'active'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '08cd5c67dfdf4393b10c041483ef7d2e'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'ci_class'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '08f262bebaea4ea2a604964a5fc8db8b'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'target_table'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '09009ce006af4f5ca5af2c979ea9e3a9'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'ci_name'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '09c3603ca16a4ec7998d5be0e391d066'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'assigned_owner'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '104612565b0a4762896c6919a58ae3db'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'estimated_roi_usd'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '10fda336744d43618d4d286e4ce85db1'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'plain_english_title'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '13141305685847a595b178b502f88253'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'impact_score'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_ux_lib_asset'
                        id: '170bacfa12074630b4ca3ac3c3cb9358'
                        key: {
                            name: 'x_1900530_ci_compa/main'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '1fff4eec5883440e9afc8250cd6598ce'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'summary_json'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '2080a0eafe7240a4bf76fb8337078bf6'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'impact_score'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '20b0c519391c4f9fa9e1f4ba2caf543c'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'audit_run'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '24c3a49d117547ccae9f3cc26aec0b3a'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'fail_count'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '25d5f02481854dbfba4de832c8bde5f5'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'ci_name'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '2742aa6beb014ce2b71f9e7f03033e08'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'rules_json'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '2d6f2c6d4b1c446baeeb81e8b49be8b1'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'framework_family'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '2e7dcbc49233462cb2d3664e1f4689c6'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'pass_count'
                        }
                    },
                    {
                        table: 'sys_ux_lib_asset'
                        id: '2e87d25de7cc40ea839035cf02c74198'
                        key: {
                            name: 'x_1900530_ci_compa/vendor-react-dom--37d902c4'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '3231960123ef4866b7f647a953adc752'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'encoded_condition'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '32af2067d5e34e75963801d510d8b260'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'fail_count'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '336e7e9d96f84e2195f6f6d7f3e4f883'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'blueprint'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '337bf61c1ccf43f5ba6b060acd76f315'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'schedule_cron'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '3480d7a067a446b88abaf936140c71e7'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'status'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '34aaebf56380477ba5c5a0835b81bbc0'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'rules_json'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '353e44db643d4a6a8f699ef3d2204649'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'name'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '3942454296594ca2b8dd0ba5717fd03f'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'last_compliance_pct'
                        }
                    },
                    {
                        table: 'sn_glider_source_artifact_m2m'
                        id: '397b730d5269466e8a2ad0f2ac9fc4f6'
                        key: {
                            application_file: '2e87d25de7cc40ea839035cf02c74198'
                            source_artifact: '74c27f9d57cd4182bcd8b92e4e019684'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: '39a7baa3d19347eaab4f83c84fe57262'
                        key: {
                            sys_security_acl: '9b54d1ad8d894ce390f7efc5e1a2a64a'
                            sys_user_role: {
                                id: '42e8909f5bf94d79b7192127b4257dec'
                                key: {
                                    name: 'x_1900530_ci_compa.blueprint_admin'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '3b16f0b4c3b749b596f5c7c4ed577cea'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'target_table'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_db_object'
                        id: '3c77d727535440ae909add683ea67345'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '3ce019b6b9a34e2b87f84030854f6d58'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'blueprint'
                        }
                    },
                    {
                        table: 'sys_user_role'
                        id: '42e8909f5bf94d79b7192127b4257dec'
                        key: {
                            name: 'x_1900530_ci_compa.blueprint_admin'
                        }
                    },
                    {
                        table: 'sn_glider_source_artifact_m2m'
                        id: '451745c0f0744a0e99b8959bbf1766aa'
                        key: {
                            application_file: '170bacfa12074630b4ca3ac3c3cb9358'
                            source_artifact: '74c27f9d57cd4182bcd8b92e4e019684'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '4d43617db4dd41838df1ef16ce022226'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'recommended_fix'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '4e6aece12f3943be8b61d553a776b1eb'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'blueprint'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_user_role'
                        id: '5479ce900423493c8f0e57c7316d518b'
                        key: {
                            name: 'x_1900530_ci_compa.data_steward'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '56e84ac59c664fd0860c2ecefae64f89'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'unlinked_mttr_min'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '5af302b1e00a44fc89a411333c4f6331'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'estimated_roi_usd'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '5d8b9b206c5a4ca8a0f3a4dfc0c0675d'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'recommended_fix'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '64026e4227844c8797aa13ca64a984d9'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'encoded_condition'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_user_role'
                        id: '6d45041bc2d748c98c66d15ca656da74'
                        key: {
                            name: 'x_1900530_ci_compa.cmdb_architect'
                        }
                    },
                    {
                        table: 'sn_glider_source_artifact'
                        id: '74c27f9d57cd4182bcd8b92e4e019684'
                        key: {
                            name: 'x_1900530_ci_compa_workspace.do - BYOUI Files'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '75138d1c626746f7949b7f3184f2727a'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'NULL'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '7545895cd4a6471db3815a3d06af8afc'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'ci_sys_id'
                        }
                    },
                    {
                        table: 'sn_glider_source_artifact_m2m'
                        id: '7c576d7109b342fcbe298ba9f0409326'
                        key: {
                            application_file: 'a832fd63fcae43cc81d9a580c91320b7'
                            source_artifact: '74c27f9d57cd4182bcd8b92e4e019684'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '7ca1256daf6947f6bb457f03be835058'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'support_group'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '80735cc2f8ed487aa8d463501c9b0b48'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'blast_radius_score'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '89d9012f8e074e2b97a302ed686ba0c5'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'framework_family'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '92593a662be94b3ca95bb1170253202d'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'support_group'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: '963663f459c7414da0effa434799412f'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'schedule_cron'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '9677e9df3453425bb8daaf7f761f21be'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'NULL'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: '9748fcb44a1d43da93efb9f76d80591c'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'ci_linked_mttr_min'
                        }
                    },
                    {
                        table: 'sys_user_role'
                        id: '9d5a765f53055f944249f301a0490e1c'
                        key: {
                            name: 'x_1900530_ci_compa.user'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'a076633a34e04116a17df5d62ff55a4d'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'exact_universe_count'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sn_glider_source_artifact_m2m'
                        id: 'a0c0a8a6f8c841c1bff720da88df8921'
                        key: {
                            application_file: 'b4490f655c094c78977e4e9117d8de6f'
                            source_artifact: '74c27f9d57cd4182bcd8b92e4e019684'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'a22e38ff91184340825d8bd2dee1a0cb'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'csdm_stage'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: 'a3807f440c434b9984ad0412cb56e396'
                        key: {
                            sys_security_acl: '9b54d1ad8d894ce390f7efc5e1a2a64a'
                            sys_user_role: {
                                id: '6d45041bc2d748c98c66d15ca656da74'
                                key: {
                                    name: 'x_1900530_ci_compa.cmdb_architect'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'a7c7f9bdf5ba4e8496dffc57e3a6a8e2'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'compliance_pct'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_ui_page'
                        id: 'a832fd63fcae43cc81d9a580c91320b7'
                        key: {
                            endpoint: 'x_1900530_ci_compa_workspace.do'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'a8609ebd12e44d66b08aff45b7868e33'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'severity'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: 'ab7c2e72b4c34d43b312124c6eff4c37'
                        key: {
                            sys_security_acl: '804ac80e168842fe86eeb08e09742297'
                            sys_user_role: {
                                id: '5479ce900423493c8f0e57c7316d518b'
                                key: {
                                    name: 'x_1900530_ci_compa.data_steward'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_db_object'
                        id: 'af962f63ce394b10ac91bfb30a98ca5f'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'b1c9878035fb45b7a6b70835cb852c3b'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'last_compliance_pct'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_ux_lib_asset'
                        id: 'b4490f655c094c78977e4e9117d8de6f'
                        key: {
                            name: 'x_1900530_ci_compa/main.js.map'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'b7597c4714b64d01b91051b900cba338'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'ci_class'
                        }
                    },
                    {
                        table: 'sys_ux_lib_asset'
                        id: 'bc785f45d3b74c53a6e40fd3b809b292'
                        key: {
                            name: 'x_1900530_ci_compa/vendor-react-dom--37d902c4.js.map'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'bd78a7d2d4c4400087fbdd8c2f78208a'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'unlinked_mttr_min'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'be166e82a9f94223b75789a07e9ea26c'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'summary_json'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'bf35bea389fd4ed690dfd6d0225c4350'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'evaluated_count'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: 'bf4e97f52c924cf0b0c023368668bfcf'
                        key: {
                            sys_security_acl: 'ead1a0b1b0a74b7eabf7879aece23fb3'
                            sys_user_role: {
                                id: '42e8909f5bf94d79b7192127b4257dec'
                                key: {
                                    name: 'x_1900530_ci_compa.blueprint_admin'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'c0126937c1964000a30e1df628d98203'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'name'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'c0d70f14d55a40959814d9cdc664d559'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'ci_sys_id'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'c6d91e24f4e74ceabc0626854f10f26a'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'csdm_stage'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'c6f0a091892f4e26bd607f2caa8d5e5f'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'evaluated_count'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'c7be48342b8640c592e81ead0f124327'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'db_profile'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'c8657d205db142a9ae52ab2393a1a9fc'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'NULL'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'ca8dc6fc579748c2adac2e1706c4ca67'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'NULL'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'cafc626b3dad48c486560d7a81d81897'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'status'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'cbc3c6d080904f1998aa0a97f8f72822'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'blast_radius_score'
                        }
                    },
                    {
                        table: 'ua_table_licensing_config'
                        id: 'ccf88e3933d94b3cbe6ac4ac89254bc5'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'cd26ec20a2bb4c1e9f8a9ea80937f368'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'db_profile'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: 'ce8acbf6488141508be64a9602679559'
                        key: {
                            sys_security_acl: '804ac80e168842fe86eeb08e09742297'
                            sys_user_role: {
                                id: '42e8909f5bf94d79b7192127b4257dec'
                                key: {
                                    name: 'x_1900530_ci_compa.blueprint_admin'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'cef8df93a3d14b3a9b2db785e2c825e6'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'compliance_pct'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: 'cf90913bed554c1593e8853e19accfff'
                        key: {
                            sys_security_acl: 'ead1a0b1b0a74b7eabf7879aece23fb3'
                            sys_user_role: {
                                id: '6d45041bc2d748c98c66d15ca656da74'
                                key: {
                                    name: 'x_1900530_ci_compa.cmdb_architect'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'cfa01ac24f7e43bc93863ea78a3dbe80'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'pass_count'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'e2c59beaf43146a98c6bd585fd1d2231'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'ci_linked_mttr_min'
                            language: 'en'
                        }
                    },
                    {
                        table: 'ua_table_licensing_config'
                        id: 'e2cb79f0b5254ec5a3c6089f45b25c3c'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'e321b228060140608bf726ea42b6ae68'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'assigned_owner'
                        }
                    },
                    {
                        table: 'sys_security_acl_role'
                        id: 'eaa3a9bb54694b13a1a4747500dc6c45'
                        key: {
                            sys_security_acl: '9b54d1ad8d894ce390f7efc5e1a2a64a'
                            sys_user_role: {
                                id: '5479ce900423493c8f0e57c7316d518b'
                                key: {
                                    name: 'x_1900530_ci_compa.data_steward'
                                }
                            }
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'ec0705bcfd2e4693a08e10ee6218cc20'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                            element: 'active'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'ed34cc9940c54c1a8a0a1f0ff34f6d68'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'severity'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'ee605335abdd4d1cb36d1952227ad69c'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'NULL'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sn_glider_source_artifact_m2m'
                        id: 'efd2467ba52e477b95e581b97907c9a2'
                        key: {
                            application_file: 'bc785f45d3b74c53a6e40fd3b809b292'
                            source_artifact: '74c27f9d57cd4182bcd8b92e4e019684'
                        }
                    },
                    {
                        table: 'sys_db_object'
                        id: 'f27b0ccbb66a4b39be751350464e28d0'
                        key: {
                            name: 'x_1900530_ci_compa_blueprint'
                        }
                    },
                    {
                        table: 'sys_documentation'
                        id: 'f7e8aaf6491846678ccd358d8e4591b6'
                        key: {
                            name: 'x_1900530_ci_compa_audit_task'
                            element: 'NULL'
                            language: 'en'
                        }
                    },
                    {
                        table: 'sys_dictionary'
                        id: 'fb6bd04ce46247609daf9f4f93678e87'
                        key: {
                            name: 'x_1900530_ci_compa_audit_run'
                            element: 'exact_universe_count'
                        }
                    },
                ]
            }
        }
    }
}
