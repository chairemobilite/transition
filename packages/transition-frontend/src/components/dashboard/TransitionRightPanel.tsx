/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import React from 'react';

import TransitNodesPanel from '../forms/node/TransitNodePanel';
import TransitAgenciesPanel from '../forms/agency/TransitAgencyPanel';
import TransitScenariosPanel from '../forms/scenario/TransitScenarioPanel';
import TransitServicesPanel from '../forms/service/TransitServicePanel';
import TransitRoutingForm from '../forms/transitRouting/TransitRoutingForm';
import TransitAccessibilityMapForm from '../forms/accessibilityMap/AccessibilityMapForm';
import AccessibilityComparisonForm from '../forms/accessibilityComparison/AccessibilityComparisonForm';
import ScenarioComparisonPanel from '../forms/comparison/ScenarioComparisonPanel';
import GtfsImportForm from '../forms/gtfs/GtfsImportForm';
import GtfsExportForm from '../forms/gtfs/GtfsExportForm';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import type { PanelSectionProps } from 'chaire-lib-frontend/lib/services/dashboard/DashboardContribution';
import PreferencesPanel from '../forms/preferences/PreferencesEdit';

interface RightPanelProps extends PanelSectionProps {
    parentRef?: React.RefObject<HTMLDivElement>;
}

const RightPanel: React.FunctionComponent<RightPanelProps> = (props: RightPanelProps) => {
    const availableRoutingCapabilities = props.availableRoutingCapabilities || [];

    return (
        <React.Fragment>
            {props.activeSection === 'nodes' && <TransitNodesPanel />}

            {props.activeSection === 'agencies' && (
                <TransitAgenciesPanel availableRoutingCapabilities={availableRoutingCapabilities} parentRef={props.parentRef} />
            )}

            {props.activeSection === 'scenarios' && <TransitScenariosPanel />}

            {props.activeSection === 'services' && <TransitServicesPanel />}

            {props.activeSection === 'accessibilityMap' && (
                <TransitAccessibilityMapForm 
                    availableRoutingCapabilities={availableRoutingCapabilities}
                />
            )}

            {props.activeSection === 'accessibilityComparison' && (
                <AccessibilityComparisonForm
                    availableRoutingCapabilities={availableRoutingCapabilities}
                />
            )}

            {props.activeSection === 'routing' && (
                <TransitRoutingForm
                    availableRoutingCapabilities={availableRoutingCapabilities}
                />
            )}

            {props.activeSection === 'comparison' && <ScenarioComparisonPanel />}

            {props.activeSection === 'gtfsImport' && serviceLocator.socketEventManager && <GtfsImportForm />}

            {props.activeSection === 'gtfsExport' && serviceLocator.socketEventManager && <GtfsExportForm />}

            {props.activeSection === 'preferences' && serviceLocator.socketEventManager && <PreferencesPanel />}
        </React.Fragment>
    );
};

export default RightPanel;
