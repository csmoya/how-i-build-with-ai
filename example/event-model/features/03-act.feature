# language: en
# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.
Feature: Act

  Rule: Tick it off
    # FORGET-2: Open tasks first, and ticked off in one step · Users who come back to their open tasks in a week: 30 % → 40 %
    A done task leaves the open list and stays in the done one.

    @golden @adopted
    Scenario: done.leaves-open-list
      Given One open task
      When They complete it
      Then It is no longer open and it is in the done list
