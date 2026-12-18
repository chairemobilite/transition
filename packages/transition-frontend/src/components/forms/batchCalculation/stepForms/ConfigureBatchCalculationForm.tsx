/*
 * Copyright 2023, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import React from 'react';
import { withTranslation, type WithTranslation } from 'react-i18next';
import _toString from 'lodash/toString';

import { _toBool } from 'chaire-lib-common/lib/utils/LodashExtensions';
import InputWrapper from 'chaire-lib-frontend/lib/components/input/InputWrapper';
import InputMultiselect from 'chaire-lib-frontend/lib/components/input/InputMultiselect';
import {
    isBatchParametersValid,
    getCompatibleBatchRoutingEngine,
    type BatchCalculationParameters
} from 'transition-common/lib/services/batchCalculation/types';
import TransitRoutingBaseComponent from '../../transitRouting/widgets/TransitRoutingBaseComponent';
import InputSelect from 'chaire-lib-frontend/lib/components/input/InputSelect';
import FormErrors from 'chaire-lib-frontend/lib/components/pageParts/FormErrors';
import type ScenarioCollection from 'transition-common/lib/services/scenario/ScenarioCollection';
import InputRadio from 'chaire-lib-frontend/lib/components/input/InputRadio';
import * as BatchAttributeSelectionWidgets from '../../transitCalculation/widgets/AttributeSelectionWidget';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import InputStringFormatted from 'chaire-lib-frontend/lib/components/input/InputStringFormatted';
import { _toInteger } from 'chaire-lib-common/lib/utils/LodashExtensions';
import type { RoutingEngineCapabilities } from 'chaire-lib-common/lib/services/routing/RoutingService';
import type { RoutingOrTransitMode } from 'chaire-lib-common/lib/config/routingModes';

export interface ConfigureCalculationParametersFormProps {
    routingParameters: BatchCalculationParameters;
    availableRoutingCapabilities?: RoutingEngineCapabilities[];
    scenarioCollection: ScenarioCollection;
    onUpdate: (routingParameters: BatchCalculationParameters, isValid: boolean) => void;
}
/**
 * Configure the scenario parameters
 *
 * @param {(ConfigureCalculationParametersFormProps  &
 * WithTranslation)} props
 * @return {*}
 */
const ConfigureCalculationParametersForm: React.FunctionComponent<
    ConfigureCalculationParametersFormProps & WithTranslation
> = (props: ConfigureCalculationParametersFormProps & WithTranslation) => {
    const [updateCnt, setUpdateCnt] = React.useState(0);
    const [errors, setErrors] = React.useState<string[]>([]);
    const [maxParallelCalculations, setMaxParallelCalculations] = React.useState<number | undefined>(undefined);

    const updateRoutingEngineAndValidity = () => {
        const routingModes = props.routingParameters.routingModes || [];
        const selectedNetworkModes = routingModes.filter((mode) => mode !== 'transit');
        const selectedEngine = getCompatibleBatchRoutingEngine(
            routingModes,
            props.availableRoutingCapabilities
        );

        if (selectedNetworkModes.length > 0) {
            props.routingParameters.engine = selectedEngine;
        } else {
            props.routingParameters.engine = undefined;
        }

        const { valid, errors: validationErrors } = isBatchParametersValid(
            props.routingParameters,
            maxParallelCalculations
        );
        const hasCompatibleEngine = selectedNetworkModes.length === 0 || selectedEngine !== undefined;
        const allErrors = hasCompatibleEngine
            ? validationErrors
            : [...validationErrors, 'transit:transitRouting:errors:NoRoutingEngineForSelectedModes'];
        props.onUpdate(props.routingParameters, valid && hasCompatibleEngine);
        setErrors(allErrors);
    };

    React.useEffect(() => {
        // validate the data on first load
        updateRoutingEngineAndValidity();
        // Get the max cpu count
        serviceLocator.socketEventManager.emit('service.parallelThreadCount', (response) => {
            setMaxParallelCalculations(response.count);
        });
    }, []);

    React.useEffect(() => {
        updateRoutingEngineAndValidity();
    }, [props.availableRoutingCapabilities, props.routingParameters.routingModes]);

    const onValueChange = (path: keyof BatchCalculationParameters, newValue: { value: any; valid?: boolean }): void => {
        props.routingParameters[path] = newValue.value as never;
        updateRoutingEngineAndValidity();
        setUpdateCnt(updateCnt + 1);
    };

    const routingModeChoices = React.useMemo(() => {
        const routingModes = Array.from(
            new Set<RoutingOrTransitMode>(
                (props.availableRoutingCapabilities || []).flatMap(({ modes }) => modes)
            )
        );
        routingModes.push('transit');
        return routingModes.map((routingMode) => {
            return {
                value: routingMode
            };
        });
    }, [props.availableRoutingCapabilities]);

    const scenarios = React.useMemo(
        () =>
            props.scenarioCollection.features.map((scenario) => ({
                value: scenario.id,
                label: scenario.toString(false)
            })),
        [props.scenarioCollection]
    );

    return (
        <div className="tr__form-section">
            {routingModeChoices.length > 0 && (
                <InputWrapper twoColumns={false} label={props.t('transit:transitRouting:RoutingModes')}>
                    <InputMultiselect
                        choices={routingModeChoices}
                        t={props.t}
                        id={'formFieldScenarioParametersRoutingModes'}
                        value={props.routingParameters.routingModes}
                        localePrefix="transit:transitPath:routingModes"
                        onValueChange={(e) => onValueChange('routingModes', { value: e.target.value })}
                    />
                </InputWrapper>
            )}
            {props.routingParameters.routingModes.includes('transit') && (
                <React.Fragment>
                    <TransitRoutingBaseComponent onValueChange={onValueChange} attributes={props.routingParameters} />

                    <InputWrapper label={props.t('transit:transitRouting:Scenario')}>
                        <InputSelect
                            id={'formFieldScenarioParametersScenario'}
                            value={props.routingParameters.scenarioId}
                            choices={scenarios}
                            t={props.t}
                            onValueChange={(e) => onValueChange('scenarioId', { value: e.target.value })}
                        />
                    </InputWrapper>
                    <InputWrapper label={props.t('transit:transitRouting:WithAlternatives')}>
                        <InputRadio
                            id={'formFieldScenarioParametersWithAlternatives'}
                            value={props.routingParameters.withAlternatives}
                            sameLine={true}
                            disabled={false}
                            choices={[
                                {
                                    value: true
                                },
                                {
                                    value: false
                                }
                            ]}
                            localePrefix="transit:transitRouting"
                            t={props.t}
                            isBoolean={true}
                            onValueChange={(e) => onValueChange('withAlternatives', { value: _toBool(e.target.value) })}
                        />
                    </InputWrapper>
                    <BatchAttributeSelectionWidgets.BooleanAttributeSelectionWidget
                        currentAttribute="detailed"
                        onValueChange={onValueChange}
                        attributes={props.routingParameters}
                    />
                    <BatchAttributeSelectionWidgets.BooleanAttributeSelectionWidget
                        currentAttribute="withGeometries"
                        onValueChange={onValueChange}
                        attributes={props.routingParameters}
                    />
                    <InputWrapper smallInput={true} label={props.t('transit:transitRouting:CpuCount')}>
                        <InputStringFormatted
                            id={'formFieldTransitBatchRoutingCpuCount'}
                            value={props.routingParameters.parallelCalculations}
                            onValueUpdated={(value) => onValueChange('parallelCalculations', value)}
                            stringToValue={_toInteger}
                            valueToString={_toString}
                            type={'number'}
                            min={1}
                            // We do not want a max bound for the CPU count as the max CPU count may change between infrastructures and we do not want an valid job to become invalid later.
                        />
                    </InputWrapper>
                </React.Fragment>
            )}
            {errors.length > 0 && <FormErrors errors={errors} />}
        </div>
    );
};

export default withTranslation('transit')(ConfigureCalculationParametersForm);
